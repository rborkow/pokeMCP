// Offline only. The continuation referee retains the true four and remaining
// HP. The coach gets a fresh, sampled observation from replaying the prefix.
// The referee and the outcome of the first game never enter the recommendation.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mixSeed } from "#lab/pilot/random";
import { renderObservation } from "#lab/pilot/render";
import { rolloutChoice } from "#lab/pilot/search-candidates";
import type { SideId } from "#lab/pilot/types";
import { SIDES } from "#lab/replays/parse";
import { observe } from "../decision.js";
import { buildPool, hash, plan, auditProvenance as provenance, type Team } from "../engine.js";
import { study } from "../lesson.js";
import { type Drill, model } from "../scouting.js";
import { group, interval, mean, round } from "../statistics.js";
import weights from "../weights.json";
import { lineups } from "./lineups.js";

import { finish, reference } from "./referee.js";

const arms = ["original", "candidate", "coach", "forecast", "attack"] as const;
type Arm = (typeof arms)[number];
type Outcomes = Record<Arm, number>;
type Row = {
    id: string;
    matchup: string;
    seat: SideId;
    turn: number;
    signal: string;
    label: string;
    advice: boolean;
    forecastAdvice: boolean;
    rolls: Outcomes[];
    gain: number;
    forecastGain: number;
    candidateGain: number;
    attackGain: number;
};
const delta = (values: Outcomes[], a: Arm, b: Arm) => mean(values.map((r) => r[a] - r[b]));

function summary(rows: Row[]) {
    if (!rows.length) return { n: 0 };
    const diff = (arm: Arm, against: Arm = "original") => {
        const val = (row: Row) => delta(row.rolls, arm, against);
        const diffs = rows.map(val);
        return {
            mean: round(mean(diffs)),
            ci95: interval(group(rows, (r) => r.matchup, val)),
            rosterCI95: interval(group(rows, (r) => r.matchup.split("-")[1], val)),
            better: diffs.filter((d) => d > 0).length,
            worse: diffs.filter((d) => d < 0).length,
            tied: diffs.filter((d) => d === 0).length,
        };
    };
    return {
        n: rows.length,
        pairs: rows.reduce((n, r) => n + r.rolls.length, 0),
        matchups: new Set(rows.map((r) => r.matchup)).size,
        score: Object.fromEntries(
            arms.map((a) => [a, round(mean(rows.flatMap((r) => r.rolls.map((v) => v[a]))))]),
        ),
        coach: diff("coach"),
        allChanges: diff("candidate"),
        forecast: diff("forecast"),
        attack: diff("attack"),
        vsForecast: diff("coach", "forecast"),
        vsAttack: diff("coach", "attack"),
        byOpponent: Object.fromEntries(
            ["tempo", "control"].map((p, i) => [
                p,
                round(
                    mean(
                        rows.map((r) =>
                            delta(
                                r.rolls.filter((_, j) => j % 2 === i),
                                "coach",
                                "original",
                            ),
                        ),
                    ),
                ),
            ]),
        ),
    };
}

async function lineup(a: Team, b: Team) {
    const { lead, back } = await plan(a, b);
    return [...lead.indices, ...back.indices];
}

const schedules = {
    smoke: [10],
    development: [10],
    confirm: [11, 12],
    replicate: [13, 14],
    public: [101],
    challenge: [15],
};
async function main() {
    const mode = process.argv[2] as keyof typeof schedules;
    if (!Object.hasOwn(schedules, mode))
        throw Error("Choose smoke, development, confirm, replicate, challenge or public");
    const rotations = schedules[mode];
    const folder = join(__dirname, "../.cache", `impact-${mode}`);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const { entries } = await buildPool("audit");
    const rows: Row[] = [];
    let early = 0;
    const trials = mode === "smoke" ? 2 : 8;
    const times: number[] = [];
    const external = mode === "public" ? await lineups(process.argv[3], process.argv[4]) : null;
    const total = external?.result.length ?? entries.length;
    if (external) console.error("Public lineups", JSON.stringify(external.meta));
    for (const k of rotations)
        for (let i = 0; i < total; i++) {
            if (mode === "smoke" && i >= 2) break;
            const a = entries[i];
            const b = entries[(i + k) % entries.length];
            const sampled = external?.result[i];
            if (
                !sampled &&
                (a.event === b.event ||
                    hash(a.team.map((m) => m.species).sort()) ===
                        hash(b.team.map((m) => m.species).sort()))
            )
                throw Error("Invalid cross-event rotation");
            const slots = sampled?.slots ?? (await lineup(a.team, b.team));
            const planned = sampled?.opponent ?? (await lineup(b.team, a.team));
            const challenge = mode === "challenge";
            // Reserve an untouched rotation for transfer to a different back pair,
            // off-prior stat points, later turns and a different follow-up pilot.
            const opponent = challenge
                ? [
                      ...planned.slice(0, 2),
                      ...[0, 1, 2, 3, 4, 5].filter((j) => !planned.includes(j)),
                  ]
                : planned;
            const foe = challenge
                ? b.team.map((m) => ({ ...m, evs: { ...m.evs, hp: 20, spe: 14 } }))
                : (sampled?.foe ?? b.team);
            const turns = challenge
                ? [3, 5]
                : external
                  ? [2 + (i % 3)]
                  : mode === "smoke" || mode === "development"
                    ? [2]
                    : [2, 4];
            for (const seat of SIDES)
                for (const turn of turns) {
                    const matchup = `${k}-${i}`;
                    const id = `${matchup}-${seat}-${turn}`;
                    const seed = 1 + (mixSeed(991, i, k, turn, seat === "p1" ? 1 : 2) % 50000);
                    const d: Drill = {
                        mine: sampled?.mine ?? a.team,
                        foe,
                        slots,
                        opponent,
                        scenario: {
                            seat,
                            seed,
                            style: challenge ? "tempo" : external ? "balanced" : "pressure",
                            spread: external || challenge ? "supplied" : "fast",
                            opening: 0,
                        },
                    };
                    const ref = await reference(d, turn);
                    if (!ref) {
                        early++;
                        continue;
                    }
                    const obs = await observe(d, ref.path.slice(0, ref.index));
                    if (
                        obs.turn !== turn ||
                        obs.kind !== "move" ||
                        hash(obs.request) !== hash(ref.views[seat].request)
                    )
                        throw Error("Decision failed to reproduce");
                    const choice = ref.path[ref.index];
                    const start = performance.now();
                    const decision = study(obs, choice);
                    times.push(performance.now() - start);
                    const extended = study(obs, choice, undefined, "forecast");
                    const signal = decision.comparison?.evidence.signal ?? "abstain";
                    const advice = signal === "rehearse";
                    const forecastAdvice = extended.comparison?.evidence.signal === "rehearse";
                    const commands: Record<Arm, string> = {
                        original: choice,
                        candidate: decision.comparison?.action ?? choice,
                        coach: advice ? decision.comparison!.action : choice,
                        forecast: forecastAdvice ? extended.comparison!.action : choice,
                        attack: rolloutChoice(obs.world!.fork(173, 471), seat),
                    };
                    const rolls: Outcomes[] = [];
                    for (let j = 0; j < trials; j++) {
                        const roll = mixSeed(0xa7e9, k, i, turn, seat === "p1" ? 1 : 2, j);
                        const unique = new Map<string, Awaited<ReturnType<typeof finish>>>();
                        for (const command of new Set(Object.values(commands))) {
                            const result = await finish(
                                ref,
                                seat,
                                command,
                                roll,
                                j % 2 === 0 ? "tempo" : "control",
                                challenge ? "pressure" : "balanced",
                            );
                            if (unique.size && result.opening !== unique.get(choice)?.opening)
                                throw Error("Unpaired opening");
                            unique.set(command, result);
                        }
                        rolls.push(
                            Object.fromEntries(
                                arms.map((arm) => [arm, unique.get(commands[arm])!.score]),
                            ) as Outcomes,
                        );
                    }
                    const row = {
                        id,
                        matchup,
                        seat,
                        turn,
                        signal,
                        advice,
                        forecastAdvice,
                        rolls,
                        label: decision.comparison?.description ?? decision.reason ?? "",
                        gain: delta(rolls, "coach", "original"),
                        forecastGain: delta(rolls, "forecast", "original"),
                        candidateGain: delta(rolls, "candidate", "original"),
                        attackGain: delta(rolls, "attack", "original"),
                    };
                    rows.push(row);
                    if (!external)
                        writeFileSync(
                            join(folder, `${id}.json`),
                            JSON.stringify({
                                row,
                                decision,
                                commands,
                                board: renderObservation(obs),
                                exercise: {
                                    roster: i,
                                    rival: (i + k) % entries.length,
                                    scenario: d.scenario,
                                    slots,
                                    opponent,
                                    path: ref.path,
                                },
                            }),
                        );
                }
            console.error(
                `Rotation ${k}, ${i + 1}/${total} matchups, ${rows.length} decisions, ${early} early finishes`,
            );
        }
    times.sort((a, b) => a - b);
    const report = {
        mode,
        rotations,
        lineups: external?.meta,
        provenance,
        weights: hash(weights),
        policy: model.coaching.policy,
        early,
        all: summary(rows),
        recommended: summary(rows.filter((r) => r.advice)),
        bySignal: Object.fromEntries(
            [...new Set(rows.map((r) => r.signal))].map((signal) => [
                signal,
                summary(rows.filter((r) => r.signal === signal)),
            ]),
        ),
        byTurn: Object.fromEntries(
            [...new Set(rows.map((r) => r.turn))].map((turn) => [
                turn,
                summary(rows.filter((r) => r.turn === turn)),
            ]),
        ),
        timingMs: {
            median: Math.round(times[Math.floor(times.length / 2)]),
            p95: Math.round(times[Math.floor(times.length * 0.95)]),
        },
    };
    writeFileSync(
        join(folder, "summary.json"),
        JSON.stringify(external ? report : { ...report, rows }, null, 2),
    );
    console.log(JSON.stringify(report, null, 2));
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
