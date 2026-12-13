import { randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hash, type Input, provenance, type report, resolve, type Team } from "./engine.js";

type Version = {
    id: string;
    parent?: string;
    note: string;
    created: string;
    input: Input;
    team: Team;
    report: Awaited<ReturnType<typeof report>>;
};
export class Versions {
    private db: DatabaseSync;
    constructor(dir: string) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (statSync(dir).mode & 0o077) throw Error("Use a private coaching directory");
        this.db = new DatabaseSync(join(dir, "versions.sqlite"));
        this.db.exec(
            "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY, body TEXT NOT NULL)",
        );
    }
    get(id: string): Version {
        const row = this.db.prepare("SELECT body FROM versions WHERE id=?").get(id);
        if (!row) throw Error("Unknown version");
        return JSON.parse(String(row.body));
    }
    list() {
        return this.db
            .prepare(
                "SELECT id,json_extract(body,'$.parent') AS parent,json_extract(body,'$.note') AS note,json_extract(body,'$.created') AS created,json_extract(body,'$.report.provenance.pool') AS pool FROM versions ORDER BY rowid DESC LIMIT 100",
            )
            .all()
            .map(({ pool, ...row }) => ({ ...row, poolChanged: pool !== provenance.pool }));
    }
    async save(job: { input: Input; report?: Version["report"] }, note: string, parent?: string) {
        if (!job.report) throw Error("Wait for a successful report");
        const { mine } = await resolve(job.input);
        if (parent) this.get(parent);
        const version: Version = {
            id: randomUUID(),
            parent,
            note,
            created: new Date().toISOString(),
            input: job.input,
            team: mine,
            report: job.report,
        };
        this.db
            .prepare("INSERT INTO versions VALUES(?,?)")
            .run(version.id, JSON.stringify(version));
        return version.id;
    }
    delete(id: string) {
        return this.db.prepare("DELETE FROM versions WHERE id=?").run(id).changes === 1;
    }
    compare(a: string, b: string) {
        const x = this.get(a);
        const y = this.get(b);
        const changes = [];
        for (const [index, m] of x.team.entries()) {
            for (const field of ["species", "moves", "ability", "item", "nature", "evs"] as const) {
                const before = m[field] ?? null;
                const after = y.team[index][field] ?? null;
                if (hash(before) !== hash(after))
                    changes.push({ slot: index + 1, field, before, after });
            }
        }
        const matched = (v: Version) =>
            hash([v.report.provenance, v.report.opponent, v.report.seed, v.report.rounds]);
        if (matched(x) !== matched(y))
            return {
                changes,
                matched: false,
                reason: "Different snapshots, opponents or seeds. Rerun both teams under matching conditions.",
            };
        const paired = x.report.options.map((option, i) => {
            const next = y.report.options[i];
            const values = option.games.map((game, j) => {
                const score = { win: 1, tie: 0.5, loss: 0 };
                return score[next.games[j].outcome] - score[game.outcome];
            });
            const bySeed = values
                .filter((_, j) => j % 2 === 0)
                .map((v, j) => (v + values[j * 2 + 1]) / 2);
            const delta = bySeed.reduce((sum, v) => sum + v, 0) / bySeed.length;
            return {
                before: option.lead,
                after: next.lead,
                pairedScoreDelta: delta,
                seeds: bySeed.length,
                betterSeeds: bySeed.filter((v) => v > 0).length,
                worseSeeds: bySeed.filter((v) => v < 0).length,
            };
        });
        return {
            changes,
            matched: true,
            paired,
            interpretation:
                "Exploratory, inconclusive for human play. Scores count ties as half. Replanning can change the selected four.",
        };
    }
    close() {
        this.db.close();
    }
}
