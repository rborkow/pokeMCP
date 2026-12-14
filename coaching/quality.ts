import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Teams } from "#lab/showdown";
import { buildPool, hash, plan } from "./engine.js";
import { analyze, type Drill, model, play } from "./scouting.js";

// Each eligible roster appears once per side. Keep the evaluation opponents
// and RNG separate from the evidence used to pick the recommendation.
async function main() {
    const { entries } = await buildPool("audit");
    const roster = (i: number) => hash(entries[i].team.map((m) => m.species).sort());
    const rotations = Array.from({ length: entries.length }, (_, i) => i + 1).filter((k) =>
        entries.every((a, i) => {
            const j = (i + k) % entries.length;
            return a.event !== entries[j].event && roster(i) !== roster(j);
        }),
    );
    const confirm = process.argv.includes("--confirm");
    const challenge = process.argv.includes("--challenge");
    if (challenge && confirm) throw Error("Choose one rotation");
    const offset = rotations[challenge ? 2 : confirm ? 1 : 0];
    const seeds = challenge
        ? [10007, 12007, 15013]
        : confirm
          ? [5039, 6073, 8093]
          : [701, 1301, 2903];
    const cards: string[] = [];
    const key: string[] = [];
    if (!offset) throw Error("No cross-event rotation");
    const rows = [];
    for (const [i, a] of entries.entries()) {
        const b = entries[(i + offset) % entries.length];
        const { drills, report } = await analyze({
            paste: Teams.export(a.team),
            sheet: b.id,
            seed: 42,
        });
        const m = report.matchups[0].original;
        const drill = drills[m.drill];
        const rival = await plan(b.team, a.team);
        const counter = [...rival.lead.indices, ...rival.back.indices];
        const trial = async (opponent: number[], move = false) => {
            const differences: number[] = [];
            let invalid = 0;
            for (const seed of seeds)
                for (const seat of ["p1", "p2"] as const) {
                    const setup: Drill = {
                        ...drill,
                        opponent,
                        scenario: { ...drill.scenario, seed, seat, style: "tempo" },
                    };
                    const left = await play(setup, move ? m.experiment!.choice : undefined);
                    const right = move
                        ? await play(setup, m.experiment!.original)
                        : await play({ ...setup, slots: drills[m.alternativeDrill].slots });
                    if (!left.accepted || !right.accepted || left.fallbacks || right.fallbacks)
                        invalid++;
                    else differences.push(left.score - right.score);
                }
            return {
                gain: differences.reduce((n, d) => n + d, 0),
                better: differences.filter((d) => d > 0).length,
                worse: differences.filter((d) => d < 0).length,
                invalid,
            };
        };
        const flipped = Number.parseInt(hash([model, a.id, b.id])[0], 16) < 8;
        const names = (slots: number[]) => slots.map((j) => a.team[j].species).join(" / ");
        const options = [drill.slots, drills[m.alternativeDrill].slots].map(
            (slots) => `Lead ${names(slots.slice(0, 2))}. Reserve ${names(slots.slice(2))}.`,
        );
        const reviewId = `Q${i + 1}`;
        if (flipped) options.reverse();
        const sheet = (team: typeof a.team) =>
            team
                .map(
                    (mon) =>
                        `- ${mon.species} @ ${mon.item || "none"} · ${mon.ability} · ${mon.nature} · ${mon.moves.join(" / ")}`,
                )
                .join("\n");
        cards.push(`## ${reviewId}

Your six

${sheet(a.team)}

Opposing six

${sheet(b.team)}

- A. ${options[0]}
- B. ${options[1]}

Choose A, B, either, or neither before looking at the example lead. What opposing play would punish each?

<details><summary>Opening exercise</summary>

They lead ${drill.opponent
            .slice(0, 2)
            .map((j) => b.team[j].species)
            .join(" / ")}. Give a first turn for both plans and describe one risk.

</details>
`);
        key.push(`## ${reviewId} · Coach used ${flipped ? "B" : "A"} for practice

${m.advice}

${m.prompt}

${m.benchmark}
`);
        const row = {
            i,
            team: a.id,
            foe: b.id,
            signal: m.evidence.signal,
            rivalWarning: m.rival.responseRisk,
            games: report.games,
            same: await trial(drill.opponent),
            counter: await trial(counter),
            differentLead: !counter
                .slice(0, 2)
                .every((s) => drill.opponent.slice(0, 2).includes(s)),
            confidence: m.confidence,
            change: m.experiment?.gain,
            stress: m.stress?.gain,
            stressLosses: m.stress?.worse,
            move: m.experiment ? await trial(drill.opponent, true) : undefined,
            prompt: m.prompt,
            advice: m.advice,
            benchmark: m.benchmark,
            example: m.example.firstTurn,
        };
        rows.push(row);
        console.error(i, row.signal, row.same.gain, row.counter.gain, row.change, row.move?.gain);
    }
    const count = (items: typeof rows, field: "same" | "counter" | "move") => {
        const outcomes = items.map((r) => r[field]).filter(Boolean);
        return {
            cases: outcomes.length,
            positive: outcomes.filter((o) => o.gain > 0).length,
            flat: outcomes.filter((o) => o.gain === 0).length,
            negative: outcomes.filter((o) => o.gain < 0).length,
            invalid: outcomes.reduce((n, o) => n + o.invalid, 0),
        };
    };
    const decisive = rows.filter((r) => ["favored", "behind"].includes(r.signal));
    const positive = rows.filter((r) => r.change > 0);
    const summary = {
        model,
        offset,
        seeds,
        trainingGames: rows.reduce((n, r) => n + r.games, 0),
        evaluationGames: rows.reduce((n, r) => n + seeds.length * 4 * (r.move ? 3 : 2), 0),
        differentLead: rows.filter((r) => r.differentLead).length,
        same: count(rows, "same"),
        warned: count(
            rows.filter((r) => r.rivalWarning),
            "counter",
        ),
        unflagged: count(
            rows.filter((r) => !r.rivalWarning),
            "counter",
        ),
        counter: count(rows, "counter"),
        decisive: count(decisive, "same"),
        decisiveCounter: count(decisive, "counter"),
        allMoves: count(rows, "move"),
        positiveMoves: count(positive, "move"),
        supported: count(
            positive.filter((r) => r.confidence === "supported"),
            "move",
        ),
    };
    const prefix = join(
        __dirname,
        ".cache",
        challenge ? "challenge" : confirm ? "confirm" : "baseline",
    );
    writeFileSync(
        `${prefix}-cards.md`,
        [
            "# Blind plan review",
            "Use open sheets with unknown stat points. Record your independent judgment before consulting the key.",
            ...cards,
        ].join("\n\n"),
    );
    writeFileSync(
        `${prefix}-key.md`,
        [
            "# Coaching review key",
            "Grade each explanation for legality, tactical accuracy, practical value and overconfidence. Record specific corrections. Simulation results do not override player judgments.",
            ...key,
        ].join("\n\n"),
    );
    writeFileSync(`${prefix}.json`, JSON.stringify({ summary, rows }, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    if (summary.same.invalid + summary.counter.invalid + summary.allMoves.invalid)
        process.exitCode = 1;
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
