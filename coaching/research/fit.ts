import { readFileSync, writeFileSync } from "node:fs";
import { PROTECT_MOVES } from "#lab/pilot/search-candidates";
import { innerSplit } from "#lab/replays/inner";
import { isUsable, type ReplayRecord, SIDES, SLOTS, toId } from "#lab/replays/parse";
import { fitLogistic } from "#lab/replays/states";
import { type Features, positions, predict, type Weights } from "../position.js";
import { group, interval, mean, round } from "../statistics.js";
import { disjoint, format, type Game, load, sha } from "./corpus.js";

const tasks = ["value", "protect", "switch"] as const;
type Task = (typeof tasks)[number];
type Row = { key: string; turn: number; x: Features; y: boolean };
type Dataset = Record<Task, Row[]>;

type Model = Record<Task, { full: Weights; simple: Weights; rate: number }>;

function dataset(groups: Map<string, ReplayRecord[]>) {
    const rows: Dataset = { value: [], protect: [], switch: [] };
    const ids: string[] = [];
    const used = new Set<string>();
    const skipped: Record<string, number> = {};
    for (const [key, games] of groups)
        for (const game of games as Game[]) {
            const exclude =
                !isUsable(game) || game.issues.length
                    ? "invalid"
                    : SIDES.some((side) =>
                            game.sheets[side].some((m) => toId(m.ability) === "illusion"),
                        )
                      ? "illusion"
                      : game.lines.some((l) => /^\|(swap|replace|-transform)\|/.test(l))
                        ? "identity"
                        : game.endedBy === "timeout"
                          ? "timeout"
                          : game.turnCount < 2
                            ? "short"
                            : null;
            if (exclude) {
                skipped[exclude] = (skipped[exclude] || 0) + 1;
                continue;
            }
            const start = rows.value.length;
            for (const frame of positions(game.lines, game.sheets)) {
                const turn = frame.turn;
                if (turn < 2) continue;
                const label = game.turns[turn - 1];
                if (!label || label.number !== turn) throw Error("Missing turn label");
                rows.value.push({ key, turn, x: frame.value, y: game.winner === "p1" });
                // A resignation can leave the last turn without a decision.
                if (turn === game.turnCount && game.endedBy !== "normal") continue;
                for (const side of SIDES)
                    for (const [i, slot] of SLOTS.entries()) {
                        const mon = frame.slots[side][i];
                        if (!mon) continue;
                        const action = label.actions[side][slot];
                        const guard = action.kind === "move" && PROTECT_MOVES.has(action.moveId);
                        const swap = action.kind === "switch" && action.voluntary;
                        // Events observed in the log, including failed attempts. |cant| or a KO before
                        // acting is a non-event. The intended command is unknowable from a replay.
                        const x = mon.x;
                        if (mon.guard) rows.protect.push({ key, turn, x, y: guard });
                        if (mon.bench) rows.switch.push({ key, turn, x, y: swap });
                    }
            }
            if (rows.value.length > start) {
                ids.push(game.id);
                used.add(key);
            }
        }
    return {
        rows,
        meta: {
            sets: groups.size,
            usedSets: used.size,
            games: ids.length,
            skipped,
            gamesHash: sha(JSON.stringify(ids.sort())),
        },
    };
}

const simple: Record<Task, string[]> = {
    value: ["alive", "hp"],
    protect: ["bias", "hp", "guarded", "hasBench"],
    switch: ["bias", "hp", "guarded", "guardAvailable"],
};
function fit(rows: Dataset) {
    const result = {} as Model;
    for (const task of tasks) {
        const data = rows[task];
        const compute = (keys: string[]) => {
            const x = data.map((r) => keys.map((k) => r.x[k]));
            const beta = fitLogistic(
                x,
                data.map((r) => r.y),
                5,
            );
            return Object.fromEntries(keys.map((k, i) => [k, Number(beta[i].toFixed(8))]));
        };
        const keys = Object.keys(data[0].x).filter(
            (k) =>
                !(task === "protect" && k === "guardAvailable") &&
                !(task === "switch" && k === "hasBench"),
        );
        result[task] = {
            full: compute(keys),
            simple: compute(simple[task]),
            rate: mean(data.map((r) => Number(r.y))),
        };
    }
    return result;
}

function evaluate(model: Model, rows: Dataset) {
    return Object.fromEntries(
        tasks.map((task) => {
            const m = model[task];
            const data = rows[task].map((r) => ({
                key: r.key,
                turn: r.turn,
                y: +r.y,
                constant: m.rate,
                simple: predict(m.simple, r.x),
                full: predict(m.full, r.x),
            }));
            const loss = (p: number, y: number) => (p - y) ** 2;
            const metrics = (k: "simple" | "full" | "constant") => {
                const bins = Array.from({ length: 10 }, () => ({ count: 0, pred: 0, obs: 0 }));
                let brier = 0;
                let logLoss = 0;
                for (const row of data) {
                    const p = row[k];
                    const y = row.y;
                    const bin = bins[Math.min(9, Math.floor(p * 10))];
                    bin.count++;
                    bin.pred += p;
                    bin.obs += y;
                    brier += loss(p, y);
                    logLoss -= Math.log(Math.max(1e-12, y ? p : 1 - p));
                }
                return {
                    brier: round(brier / data.length),
                    logLoss: round(logLoss / data.length),
                    calibrationError: round(
                        bins.reduce((a, b) => a + Math.abs(b.pred - b.obs), 0) / data.length,
                    ),
                    ...(k === "full"
                        ? {
                              bins: bins
                                  .filter((b) => b.count)
                                  .map((b) => [
                                      b.count,
                                      round(b.pred / b.count),
                                      round(b.obs / b.count),
                                  ]),
                          }
                        : {}),
                };
            };
            const delta = (r: (typeof data)[number]) => loss(r.full, r.y) - loss(r.simple, r.y);
            const bySet = group(data, (r) => r.key, delta);
            return [
                task,
                {
                    events: data.length,
                    sets: bySet.size,
                    observed: round(mean(data.map((r) => r.y))),
                    constant: metrics("constant"),
                    simple: metrics("simple"),
                    full: metrics("full"),
                    brierDelta: round(mean(data.map(delta))),
                    ci95: interval(bySet),
                    turns: [data.filter((r) => r.turn <= 3), data.filter((r) => r.turn >= 4)].map(
                        (a) => ({ n: a.length, delta: round(mean(a.map(delta))) }),
                    ),
                },
            ];
        }),
    );
}

async function main() {
    const [, , mode, directory, path, reference] = process.argv;
    if ((mode !== "train" && mode !== "test") || !directory || !path)
        throw Error("Usage: fit.ts train|test REPLAYS MODEL.json");
    const groups = await load(directory, mode);
    const { fit: train, tune } =
        mode === "train" ? innerSplit(groups) : { fit: null, tune: groups };
    if (train) {
        const { rows, meta } = dataset(train);
        const counts = Object.fromEntries(tasks.map((t) => [t, rows[t].length]));
        const model = fit(rows);
        writeFileSync(
            path,
            `${JSON.stringify(
                {
                    version: "public-midgame-v1",
                    format: format(mode),
                    training: { ...meta, counts },
                    model,
                },
                null,
                4,
            )}\n`,
            { flag: "wx" },
        );
    }
    const artifact = readFileSync(path, "utf8");
    const { rows, meta } = dataset(tune);
    const metrics = evaluate(JSON.parse(artifact).model, rows);
    const source = train ?? (reference ? innerSplit(await load(reference, "train")).fit : null);
    const unseen = source ? dataset(disjoint(source, tune)) : null;
    const dates = (groups: Map<string, ReplayRecord[]>) => {
        const stamps = Array.from(groups.values())
            .flat()
            .map((g) => g.uploadTime);
        return [Math.min(...stamps), Math.max(...stamps)].map((t) =>
            new Date(t * 1000).toISOString(),
        );
    };
    console.log(
        JSON.stringify(
            {
                sample: mode === "train" ? "mc-tune" : "md-test",
                modelHash: sha(artifact),
                ...meta,
                trainingDates: source ? dates(source) : undefined,
                sampleDates: dates(tune),
                metrics,
                unseen: unseen?.meta.games
                    ? { ...unseen.meta, metrics: evaluate(JSON.parse(artifact).model, unseen.rows) }
                    : undefined,
            },
            null,
            2,
        ),
    );
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
