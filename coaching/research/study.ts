import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { generator, mixSeed, textSeed } from "#lab/pilot/random";
import { renderObservation, slotMoveOptions } from "#lab/pilot/render";
import { observe, options } from "../decision.js";
import { buildPool, hash, auditProvenance as provenance } from "../engine.js";
import { study } from "../lesson.js";
import { type Drill, model } from "../scouting.js";
import { mean, round } from "../statistics.js";
import { teachingPoint } from "../teaching.js";
import weights from "../weights.json";
import { finish, reference } from "./referee.js";

type PickDrill = {
    scenario: Drill["scenario"];
    slots: number[];
    opponent: number[];
    path: string[];
};
type Phase = "baseline" | "practice" | "transfer";
type Pick = "A" | "B";
type Card = { id: string; phase: Phase; board: string; A: string; B: string; hint?: string };
type Source = {
    row: {
        id: string;
        matchup: string;
        advice: boolean;
        candidateGain: number;
        turn: number;
        rolls: { original: number; candidate: number }[];
    };
    decision: ReturnType<typeof study>;
    commands: { original: string; candidate: string };
    board: string;
    exercise: PickDrill & { roster: number; rival: number };
};
export type Key = { packet: string; cases: { id: string; phase: Phase; A: number; B: number }[] };
const root = join(__dirname, "../.cache");
const read = (path: string) => readFileSync(path, "utf8");

// Screen for a meaningful gap in either direction on the earlier eight
// trials, then 64 fresh paired games. A separate 128 pairs score each locked case.
// Reserve the replication rotation for unaided transfer.
function cases(mode: "confirm" | "replicate") {
    const base = join(root, `impact-${mode}`);
    const summary = JSON.parse(read(join(base, "summary.json")));
    if (
        summary.mode !== mode ||
        summary.weights !== hash(weights) ||
        summary.policy !== model.coaching.policy ||
        hash(summary.provenance) !== hash(provenance)
    )
        throw Error("Re-run the impact audit for the current model");
    return (summary.rows as Source["row"][])
        .map((row) => {
            const item: Source = JSON.parse(read(join(base, `${row.id}.json`)));
            if (hash(item.row) !== hash(row)) throw Error("Stale study case");
            return item;
        })
        .filter(
            (item) =>
                item.decision.comparison &&
                item.commands.candidate !== item.commands.original &&
                Math.abs(item.row.candidateGain) >= 0.25,
        )
        .sort((a, b) => hash(a.row.id).localeCompare(hash(b.row.id)));
}

export async function buildPacket() {
    const { entries } = await buildPool("audit");
    const team = (i: number) => entries[i].team;
    const rosters = entries.map((_, i) =>
        hash(
            team(i)
                .map((m) => m.species)
                .sort(),
        ),
    );
    const drill = (c: Source): Drill => ({
        mine: team(c.exercise.roster),
        foe: team(c.exercise.rival),
        slots: c.exercise.slots,
        opponent: c.exercise.opponent,
        scenario: c.exercise.scenario,
    });
    const assess = async (
        item: Source,
        ref: NonNullable<Awaited<ReturnType<typeof reference>>>,
        seed: number,
        nPairs: number,
    ) => {
        const seat = item.exercise.scenario.seat;
        const { commands } = item;
        const scores = { original: 0, candidate: 0 };
        for (let n = 0; n < nPairs; n++) {
            let reply: string | undefined;
            for (const arm of ["original", "candidate"] as const) {
                const result = await finish(
                    ref,
                    seat,
                    commands[arm],
                    mixSeed(seed, textSeed(item.row.id), n),
                    n % 2 ? "tempo" : "control",
                    n % 4 < 2 ? "balanced" : "pressure",
                );
                if (reply && reply !== result.opening) throw Error("Unpaired study trial");
                reply = result.opening;
                scores[arm] += result.score / nPairs;
            }
        }
        return scores;
    };
    const classify = async (mode: "confirm" | "replicate") => {
        const classified = [];
        for (const c of cases(mode)) {
            const ref = await reference(drill(c), c.row.turn);
            if (!ref || renderObservation(ref.views[c.exercise.scenario.seat]) !== c.board)
                throw Error("Study board changed");
            const screen = await assess(c, ref, 0xc501, 64);
            if (Math.abs(screen.candidate - screen.original) < 0.1875) continue;
            const obs = ref.views[c.exercise.scenario.seat];
            const { original, alternatives } = options(
                obs,
                c.commands.original,
                c.commands.candidate,
            );
            const { topic } = teachingPoint(obs, alternatives[0], original);
            classified.push({ ...c, topic, gap: Math.abs(screen.candidate - screen.original) });
        }
        return classified.sort((a, b) => b.gap - a.gap);
    };
    const pools = { confirm: await classify("confirm"), replicate: await classify("replicate") };

    const used = new Set<string>();
    const cards: Card[] = [];
    const key: Key["cases"] = [];
    const schedule: Phase[] = ["baseline", "practice", "transfer"].flatMap((x) => Array(4).fill(x));
    // Match one position per topic in each phase. Only the practice round
    // can show help. Keep both teams disjoint throughout the entire packet.
    type Classified = (typeof pools.confirm)[number];
    const blocks: Classified[][] = [[], [], []];

    const adviceCounts = [0, 0, 0];
    const reserve = (c: Classified) => [rosters[c.exercise.roster], rosters[c.exercise.rival]];
    const topicsByScarcity = [...new Set(pools.confirm.map((c) => c.topic))];
    const capacity = (topic: string) =>
        pools.confirm.filter((c) => c.topic === topic).length *
        pools.replicate.filter((c) => c.topic === topic).length;
    topicsByScarcity.sort((a, b) => capacity(a) - capacity(b));
    const rank = (c: Classified) => topicsByScarcity.indexOf(c.topic);
    pools.confirm.sort((a, b) => rank(a) - rank(b));
    console.error(
        "Qualified questions by skill",
        topicsByScarcity.map((topic) => [
            topic,
            pools.confirm.filter((c) => c.topic === topic).length,
            pools.replicate.filter((c) => c.topic === topic).length,
        ]),
    );
    let visits = 0;
    const select = (n: number): boolean => {
        if (n === 12) return true;
        if (++visits > 1000000) throw Error("Study selection budget exhausted");
        const block = n % 3;
        const pool = block === 2 ? pools.replicate : pools.confirm;
        for (const c of pool) {
            if (
                block === 0 &&
                (rank(c) > topicsByScarcity.length - (4 - blocks[0].length) ||
                    (blocks[0].length && rank(c) <= rank(blocks[0].at(-1)!)))
            )
                continue;
            const followed = adviceCounts[block] + Number(c.row.advice);
            if (followed > 2 || blocks[block].length + 1 - followed > 2) continue;
            if (block !== 0 && c.topic !== blocks[0].at(-1)!.topic) continue;
            const [a, b] = reserve(c);
            if (used.has(a) || used.has(b) || a === b) continue;
            used.add(a);
            used.add(b);
            blocks[block].push(c);
            adviceCounts[block] = followed;
            if (select(n + 1)) return true;
            adviceCounts[block] -= Number(c.row.advice);
            blocks[block].pop();
            used.delete(a);
            used.delete(b);
        }
        return false;
    };
    if (!select(0)) throw Error("Insufficient disjoint cases for a matched study");
    const chosen = blocks.flatMap((block) =>
        block.sort((a, b) => hash(["order", a.row.id]).localeCompare(hash(["order", b.row.id]))),
    );
    console.error("Four skills", blocks[0].map((c) => c.topic).join(", "));
    for (const [i, item] of chosen.entries()) {
        const phase = schedule[i];
        const { row, commands, board, exercise } = item;
        const { scenario, slots, opponent } = exercise;
        const seat = scenario.seat;
        const ref = await reference(
            { mine: team(exercise.roster), foe: team(exercise.rival), scenario, slots, opponent },
            row.turn,
        );
        if (
            !ref ||
            renderObservation(ref.views[seat]) !== board ||
            ref.path[ref.index] !== commands.original
        )
            throw Error("Study board changed");
        const obs = await observe(drill(item), ref.path.slice(0, ref.index));
        const decision = study(obs, commands.original);
        if (
            decision.comparison?.action !== commands.candidate ||
            decision.comparison.topic !== item.topic ||
            hash(decision.comparison.evidence) !== hash(item.decision.comparison?.evidence)
        )
            throw Error("The coaching policy changed. Refresh the regression cases.");
        const scores = await assess(item, ref, 0x57af, 128);
        const readable = (command: string) =>
            command
                .split(",")
                .map((part, index) => {
                    const raw = part.trim().replace(/ mega\b/, "");
                    const actor = ref.views[seat].request.side.pokemon[index].details.split(",")[0];
                    const label =
                        slotMoveOptions(ref.views[seat], index).find(([cmd]) => cmd === raw)?.[1] ??
                        raw;
                    return `${actor} — ${part.includes(" mega") ? "Mega Evolve and use " : ""}${label}`;
                })
                .join("\n");
        const flipped = Number.parseInt(hash([row.id, "blind"])[0], 16) < 8;
        const order = flipped
            ? (["candidate", "original"] as const)
            : (["original", "candidate"] as const);
        const id = `D${cards.length + 1}`;
        const comparison = decision.comparison!;
        const hint =
            phase === "practice"
                ? [
                      `The baseline play was ${order[0] === "original" ? "A" : "B"}.`,
                      comparison.topic,
                      comparison.cue,
                      comparison.description,
                      comparison.verdict,
                      comparison.explanation,
                      comparison.warning,
                      comparison.tradeoffs.upside,
                      comparison.tradeoffs.downside,
                      `One simulated line. ${comparison.example.change.join(" → ")}`,
                      comparison.example.followUp.length
                          ? `Possible follow-up. ${comparison.example.followUp.join(" → ")}`
                          : "",
                      comparison.risk
                          ? `One worse outcome began with ${comparison.risk.change.join(" → ")}`
                          : "",
                      comparison.question,
                      decision.assumptions,
                  ]
                      .filter(Boolean)
                      .join("\n\n")
                : undefined;
        cards.push({
            id,
            phase,
            board: board.split("Your options (send the text before the colon):")[0].trim(),
            A: readable(commands[order[0]]),
            B: readable(commands[order[1]]),
            hint,
        });
        key.push({
            id,
            phase,
            A: scores[order[0]],
            B: scores[order[1]],
        });
    }
    const template = read(join(__dirname, "worksheet.html"));
    const packet = hash({ cards, key, template });
    const data = JSON.stringify({ packet, cards }).replaceAll("<", "\\u003c");
    return { html: template.replace('"PACKET_DATA"', () => data), key: { packet, cases: key } };
}

const answer = z.enum(["A", "B"]);
const response = z
    .object({
        packet: z.string(),
        session: z.string().uuid(),
        arm: z.enum(["coach", "control"]),
        answers: z.array(
            z
                .object({
                    id: z.string(),
                    initial: answer,
                    final: answer,
                    helpful: z.enum(["yes", "no", "unsure"]).optional(),
                })
                .strict(),
        ),
    })
    .strict();

export function score(key: Key, raw: unknown[]) {
    const seen = new Set<string>();
    const players = raw.map((input) => {
        const sheet = response.parse(input);
        if (
            key.packet !== sheet.packet ||
            seen.has(sheet.session) ||
            sheet.answers.length !== key.cases.length
        )
            throw Error("Wrong packet, incomplete or duplicate response");
        seen.add(sheet.session);
        const values = key.cases.map((c, i) => {
            const a = sheet.answers[i];
            const graded = c.phase === "practice" && sheet.arm === "coach";
            if (
                a.id !== c.id ||
                (c.phase !== "practice" && a.initial !== a.final) ||
                graded !== Boolean(a.helpful)
            )
                throw Error("Invalid answer sequence");
            const relative = (pick: Pick) => c[pick] - (c.A + c.B) / 2;
            return {
                phase: c.phase,
                initial: relative(a.initial),
                final: relative(a.final),
                useful: a.helpful === "yes",
            };
        });
        const baseline = mean(values.filter((v) => v.phase === "baseline").map((v) => v.final));
        const transfer = mean(values.filter((v) => v.phase === "transfer").map((v) => v.final));
        const practice = values.filter((v) => v.phase === "practice");
        return {
            arm: sheet.arm,
            baseline,
            transfer,
            gain: transfer - baseline,
            immediate: mean(practice.map((v) => v.final - v.initial)),
            useful: mean(practice.map((v) => Number(v.useful))),
        };
    });
    const summary = (arm: "coach" | "control") => {
        const rows = players.filter((p) => p.arm === arm);
        if (!rows.length) return null;
        return {
            n: rows.length,
            baseline: round(mean(rows.map((r) => r.baseline))),
            transfer: round(mean(rows.map((r) => r.transfer))),
            gain: round(mean(rows.map((r) => r.gain))),
            immediate: round(mean(rows.map((r) => r.immediate))),
            helpful: arm === "coach" ? round(mean(rows.map((r) => r.useful))) : undefined,
        };
    };
    const coach = summary("coach");
    const control = summary("control");
    const group = (arm: "coach" | "control") =>
        players.filter((p) => p.arm === arm).map((p) => p.gain);
    const treated = group("coach");
    const unaided = group("control");
    // Sample participants, never individual answers. This describes variation
    // across participants on this fixed packet, not across arbitrary questions.
    const rng = generator(20261214);
    const resample = (values: number[]) =>
        mean(values.map(() => values[Math.floor(rng() * values.length)]));
    const draws =
        treated.length > 1 && unaided.length > 1
            ? Array.from({ length: 2000 }, () => resample(treated) - resample(unaided)).sort(
                  (a, b) => a - b,
              )
            : null;
    return {
        coach,
        control,
        transferLift: coach && control ? round(mean(treated) - mean(unaided)) : null,
        transferInterval95: draws ? [round(draws[49]), round(draws[1949])] : null,
        note: "Descriptive pilot only. Scores are paired simulated endgame points above the two-option midpoint. Unassisted transfer is the primary outcome.",
    };
}

async function main() {
    const [mode, ...paths] = process.argv.slice(2);
    const keyPath = (packet: string) => join(root, `study-key-${packet}.json`);
    if (mode === "pack") {
        const { html, key } = await buildPacket();
        writeFileSync(join(root, "study.html"), html);
        writeFileSync(keyPath(key.packet), JSON.stringify(key), { mode: 0o600 });
        console.log(
            "Offline worksheet written to coaching/.cache/study.html. Keep the matching study-key-*.json separate.",
        );
    } else if (mode === "score" && paths.length) {
        const raw = paths.map((p) => JSON.parse(read(p)));
        const packet = z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .parse(raw[0]?.packet);
        console.log(JSON.stringify(score(JSON.parse(read(keyPath(packet))), raw), null, 2));
    } else throw Error("Choose pack or score followed by exported answer files");
}

if (require.main === module)
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
