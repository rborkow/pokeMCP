import { buildPool, hash, type Input, parse, type Team } from "./engine.js";
import type { Jobs } from "./jobs.js";

// Use one top placing per event. Keep the two latest events out of selection.
// Deduplicate rosters across events and exclude a copy of the submitted six.
export async function opponents(paste: string, seed: number) {
    const key = (team: Team) => hash(team.map((m) => m.species).sort());
    const seen = new Set([key(await parse(paste))]);
    const events = new Set<string>();
    const tests: Input[] = [];
    for (const row of (await buildPool()).entries) {
        const roster = key(row.team);
        if (events.has(row.event) || seen.has(roster)) continue;
        events.add(row.event);
        seen.add(roster);
        tests.push({ paste, sheet: row.id, rounds: 2, seed });
        if (tests.length === 6) break;
    }
    if (tests.length < 4) throw Error("Need four distinct events and rosters");
    return tests;
}
export class Field {
    private groups = new Map<string, string[]>();
    constructor(private jobs: Jobs) {}
    async start(paste: string, seed: number) {
        const tests = await opponents(paste, seed);
        for (const [key, ids] of this.groups) {
            try {
                for (const id of ids) this.jobs.get(id);
            } catch {
                this.groups.delete(key);
            }
        }
        const ids = this.jobs.batch(tests);
        const group = hash(ids);
        this.groups.set(group, ids);
        return { group, ids };
    }
    result(group: string) {
        const ids = this.groups.get(group);
        if (!ids) throw Error("Unknown field run");
        const jobs = ids.map((id) => this.jobs.get(id));
        if (jobs.some((j) => !j.report))
            return { jobs: jobs.map(({ id, state, error }) => ({ id, state, error })) };
        const rows = jobs.map(({ id, report: r }) => {
            const scores = r!.options.map((o) => (o.wins + 0.5 * o.ties) / o.games.length);
            const deltas = ["balanced", "pressure"].map((persona) => {
                const values = r!.options.map((o) =>
                    o.games
                        .filter((g) => g.persona === persona)
                        .reduce(
                            (s, g) => s + (g.outcome === "win" ? 1 : g.outcome === "tie" ? 0.5 : 0),
                            0,
                        ),
                );
                return values[0] - values[1];
            });
            return {
                id,
                sheet: r!.sheet,
                date: r!.date,
                scores,
                pilotReversal: deltas[0] * deltas[1] < 0,
                leads: r!.options.map((o) => o.lead),
            };
        });
        const heldOut = rows.slice(0, 2);
        const selection = rows.slice(2);
        const margin = selection.reduce((s, r) => s + r.scores[0] - r.scores[1], 0);
        const selected = margin >= 0 ? 0 : 1;
        const gaps = heldOut.map((r) => r.scores[selected] - r.scores[1 - selected]);
        return {
            selection,
            heldOut,
            policy: selected === 0 ? "planner" : "back pair first",
            selectionTie: margin === 0,
            heldOutScoreDeltas: gaps,
            weakestJob: heldOut.slice().sort((a, b) => a.scores[selected] - b.scores[selected])[0]
                .id,
            interpretation:
                "One eligible sheet per event. Scores are planner then back pair, ties count half. Select on older events, evaluate on two newer events. Ties favor planner. Two test events are insufficient for a reliable population estimate. Use weakestJob with practice_open.",
        };
    }
}
