/**
 * `{format}:_sets`, the one KV key default sets are read from (src/stats.ts):
 * it must give the same set as the full records, in both shapes of statistics,
 * and its absence must only cost speed.
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { indexReceipt, usageKvEntries } from "../../scripts/lib/kv-entries.js";
import { loadTypical } from "../connector/matchup.js";
import { loadRegulation } from "../regulations/loader.js";
import { REGULATIONS } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { getFormatIndex, readPokemonStats, readSetStats } from "../stats.js";

const tally = (prefix: string, count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`${prefix}${i}`, count - i]));

/** A Smogon-shaped record: ids for keys, long tails, the top entries not first. */
const smogon = {
    Garchomp: {
        usage: 0.3,
        Abilities: { noability: 9, sandveil: 1, roughskin: 8 },
        Items: { ...tally("filler", 40), nothing: 90, lifeorb: 80 },
        Moves: { "": 99, ...tally("move", 60), earthquake: 90, protect: 90 },
        Spreads: { "Jolly:0/0/0/0/0/0": 1, "Adamant:2/32/0/0/0/32": 5, "Adamant:0/0/0/0/0/1": 5 },
        Teammates: { Incineroar: 1 },
    },
};
const inGame = {
    Charizard: {
        rank: 1,
        Abilities: { Blaze: 90, "Solar Power": 10 },
        Items: { "Charizardite Y": 95, "Life Orb": 5 },
        Moves: { "Heat Wave": 99, Protect: 80 },
        Spreads: { "Timid:2/0/0/32/0/32": 50 },
        Teammates: { Incineroar: 40 },
    },
};

function store(entries: { key: string; value: string }[]) {
    const stored = new Map(entries.map((entry) => [entry.key, entry.value]));
    const reads: string[] = [];
    const ttls: number[] = [];
    const env = {
        POKEMON_STATS: {
            get: async (key: string, options: { cacheTtl: number }) => {
                reads.push(key);
                ttls.push(options.cacheTtl);
                const value = stored.get(key);
                return value === undefined ? null : JSON.parse(value);
            },
        },
    } as unknown as Env;
    return { env, reads, ttls, stored };
}

function without<T extends object>(record: T | null, ...keys: string[]) {
    return Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => !keys.includes(key)));
}

describe("default sets in one key", () => {
    it("gives a calculation the same Smogon set as the full record", async () => {
        // Each format id is used once: the module's caches outlive a test.
        const regulation = (id: string) =>
            ({ ...REGULATIONS[0], id, showdownFormatId: id }) as RegulationSet;
        const typical = async (id: string, withPack: boolean) => {
            const { pokemon, sets } = usageKvEntries(id, {}, smogon);
            const { env, reads } = store(withPack ? [...pokemon, sets] : pokemon);
            const set = await loadTypical("Garchomp", regulation(id), env);
            return { set, reads };
        };
        const packed = await typical("setpacka", true);
        const single = await typical("setpackb", false);
        assert.ok(packed.set);
        assert.deepEqual(packed.set, single.set);
        assert.equal(packed.set.item, "lifeorb");
        assert.equal(packed.set.ability, "roughskin");
        assert.equal(packed.set.spread?.nature, "Adamant");
        assert.deepEqual(packed.set.moves.slice(0, 2), ["earthquake", "protect"]);
        assert.deepEqual(packed.reads, ["setpacka:_sets"]);
    });

    it("reads in-game records and their Mega Evolutions the same way", async () => {
        const prefix = "munchstats:champions-regmd";
        const { pokemon, sets } = usageKvEntries(prefix, { usageKind: "rank" }, inGame);
        const { env } = store([...pokemon, sets]);
        for (const name of ["Charizard", "Charizard-Mega-Y", "Charizard-Mega-X"]) {
            const packed = await readSetStats(name, prefix, env);
            const full = await readPokemonStats(name, prefix, env);
            assert.deepEqual(without(packed, "Teammates"), without(full, "Teammates"), name);
        }
        assert.equal(await readSetStats("Garchomp", prefix, env), null);
        assert.equal(await readSetStats("constructor", prefix, env), null);
    });

    it("breaks ties as the full record does once misread Mega Stones are merged", async () => {
        const prefix = "munchstats:champions-regmc";
        const { pokemon, sets } = usageKvEntries(
            prefix,
            { usageKind: "rank" },
            {
                Blastoise: {
                    rank: 1,
                    Items: { "Charizardite Y": 25, "Life Orb": 50, "Charizardite X": 25 },
                },
            },
        );
        const { env } = store([...pokemon, sets]);
        const packed = await readSetStats("Blastoise", prefix, env);
        const full = await readPokemonStats("Blastoise", prefix, env);
        assert.deepEqual(Object.entries(packed?.Items ?? {}), Object.entries(full?.Items ?? {}));
    });

    it("reads the single record of a Pokémon the key doesn't have yet", async () => {
        const { sets } = usageKvEntries("setpackf", {}, smogon);
        const newer = { Pikachu: { Moves: { protect: 1 } } };
        const { pokemon, index } = usageKvEntries("setpackf", {}, newer);
        const dropped = usageKvEntries("setpackf", {}, { Raichu: { Moves: { protect: 1 } } });
        const { env, reads } = store([...pokemon, ...dropped.pokemon, index, sets]);
        assert.deepEqual((await readSetStats("Pikachu", "setpackf", env))?.Moves, { protect: 1 });
        reads.length = 0;
        // Left over from an earlier upload, and not in the statistics any more.
        assert.equal(await readSetStats("Raichu", "setpackf", env), null);
        assert.equal(await readSetStats("Ditto", "setpackf", env), null);
        assert.deepEqual(reads, []);
    });

    it("makes one read for many Pokémon asked for at once", async () => {
        const { sets } = usageKvEntries("setpackc", {}, smogon);
        const { env, reads } = store([sets]);
        await Promise.all(
            ["Garchomp", "garchomp", "Garchomp"].map((n) => readSetStats(n, "setpackc", env)),
        );
        assert.deepEqual(reads, ["setpackc:_sets"]);
    });

    it("falls back to single records when the key fails to load, and tries it again", async () => {
        const { pokemon, sets } = usageKvEntries("setpackd", {}, smogon);
        const { env, reads } = store([...pokemon, sets]);
        const { get } = env.POKEMON_STATS as unknown as { get: (...args: unknown[]) => unknown };
        let failing = true;
        (env.POKEMON_STATS as unknown as { get: unknown }).get = (key: string, o: unknown) => {
            if (failing && key.endsWith(":_sets")) throw new Error("KV is down");
            return get(key, o);
        };
        assert.ok((await readSetStats("Garchomp", "setpackd", env))?.Teammates, "the full record");
        failing = false;
        assert.equal((await readSetStats("Garchomp", "setpackd", env))?.Teammates, undefined);
        assert.deepEqual(reads, ["setpackd:garchomp", "setpackd:_sets"]);
    });
});

describe("the copy an upload is checked by", () => {
    it("has a key of its own per upload, the index's value, and goes away", () => {
        const { index } = usageKvEntries("munchstats:x", { usageKind: "rank" }, inGame);
        const receipt = indexReceipt(index, "2026-12-27T19:39:30.827Z");
        assert.equal(receipt.key, "munchstats:x:_index:2026-12-27T19:39:30.827Z");
        assert.equal(receipt.value, index.value);
        assert.equal(receipt.expiration_ttl, 86400);
    });
});

describe("KV reads", () => {
    it("don't let KV remember a missing index or eligible list for over an hour", async () => {
        const { env, ttls } = store([]);
        assert.equal(await getFormatIndex("setpacke", env), null);
        await assert.rejects(loadRegulation(REGULATIONS[0], env));
        assert.deepEqual(ttls, [3600, 3600]);
    });

    it("keep the eligible list, but never a missing one", async () => {
        const regulation = REGULATIONS[0];
        const { env, reads, stored } = store([]);
        await assert.rejects(loadRegulation(regulation, env));
        stored.set(
            regulation.legalityKvKey,
            JSON.stringify({
                regulationId: regulation.id,
                fetchedAt: "2026-12-01",
                sourceUrl: "https://example.com",
                version: 1,
                pokemon: ["Garchomp"],
            }),
        );
        reads.length = 0;
        const first = await loadRegulation(regulation, env);
        const second = await loadRegulation(regulation, env);
        assert.ok(first.allowedPokemonIds.has("garchomp"));
        assert.equal(second, first);
        assert.equal(reads.length, 1);
    });
});
