import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseReplay, type ReplayRecord, SIDES, toId } from "#lab/replays/parse";
import { groupSets, setKey } from "#lab/replays/sets";
import { readSplitManifest } from "#lab/replays/split";
import { readReplayFiles, replaySchema } from "#lab/replays/storage";

export type Game = ReplayRecord & { lines: string[] };

export const sha = (x: string) => createHash("sha256").update(x).digest("hex");
export const format = (mode: "train" | "test") =>
    `gen9championsvgc2026regm${mode === "train" ? "c" : "d"}bo3`;

export async function load(directory: string, mode: "train" | "test") {
    const split = mode === "train" ? await readSplitManifest(join(directory, "_split.json")) : null;
    if (mode === "train" && split?.format !== format(mode))
        throw Error("M-C training split required");
    const games: Game[] = [];
    for await (const raw of readReplayFiles(directory)) {
        const json = replaySchema.parse(raw);
        if (
            json.formatid !== format(mode) ||
            json.password ||
            (json.private && json.private !== "0")
        )
            throw Error("Unexpected format or non-public record");
        // Read only the series header to check membership before parsing any decisions or outcome.
        if (split) {
            const header = json.log.split("|turn|", 1)[0];
            const key = setKey(parseReplay({ ...json, log: header }));
            if (split.assignments[key] !== "train") continue;
        }
        const game = parseReplay(json);
        if (split && split.assignments[setKey(game)] !== "train") throw Error("Split mismatch");
        games.push({ ...game, lines: json.log.split(/\r?\n/) });
    }
    const groups = groupSets(games);
    if (
        split &&
        (groups.size !== split.setCounts.train || games.length !== split.replayCounts.train)
    )
        throw Error(`Incomplete training set: ${groups.size} sets / ${games.length} games`);
    if (mode === "test") {
        const manifest = JSON.parse(readFileSync(join(directory, "_sample.json"), "utf8"));
        const ids = games
            .map((g) => g.id)
            .sort()
            .join(",");
        if (
            games.length !== manifest.games ||
            sha(`coach-md-20261214/${ids}`) !== manifest.idsDigest
        )
            throw Error("Incomplete or inconsistent current sample");
    }
    if (!groups.size) throw Error("Empty sample");
    return groups;
}

// Remove a whole set if either player or either six-species roster occurred
// anywhere in the inner fitting split. These keys never leave memory.
export function disjoint(train: Map<string, ReplayRecord[]>, test: Map<string, ReplayRecord[]>) {
    const tags = (r: ReplayRecord) =>
        SIDES.flatMap((s) => [
            `player/${toId(r.players[s])}`,
            `six/${r.sheets[s]
                .map((m) => toId(m.species))
                .sort()
                .join(",")}`,
        ]);
    const seen = new Set(Array.from(train.values()).flat().flatMap(tags));
    return new Map(
        Array.from(test).filter(([, games]) =>
            games.every((g) => tags(g).every((k) => !seen.has(k))),
        ),
    );
}
