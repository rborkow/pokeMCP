/**
 * The check that runs the connector over fetched statistics before they are
 * stored. Records are made up, in each source's own shape.
 */
import { strict as assert } from "node:assert";
import { beforeEach, describe, it, mock } from "node:test";
import { usageKvEntries } from "../../scripts/lib/kv-entries.js";
import { checkUsage } from "../../scripts/lib/usage-check.js";
import { toID } from "../data-loader.js";
import { getRegulation } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { useInGameUsage } from "./helpers/in-game-usage.js";

const IN_GAME = getRegulation("champions-regmd") as RegulationSet;
useInGameUsage(IN_GAME);
const IN_GAME_KEY = `munchstats:${IN_GAME.id}`;
const LADDER = getRegulation("champions-regmc") as RegulationSet;
const LADDER_KEY = LADDER.showdownFormatId as string;

const NAMES = [
    "Incineroar",
    "Garchomp",
    "Kingambit",
    "Volcarona",
    "Gyarados",
    "Sneasler",
    "Tyranitar",
    "Aggron",
    "Whimsicott",
    "Rotom-Wash",
];
const SET = {
    Abilities: { Intimidate: 100 },
    Items: { "Sitrus Berry": 60, "Life Orb": 40 },
    Moves: { Protect: 95, "Fake Out": 90, "Flare Blitz": 80, "Knock Off": 70 },
    Spreads: { "Adamant:32/32/0/0/0/2": 50 },
};
type Set = Record<string, Record<string, number>>;

/** MunchStats' shape: display names, percentages, ranks. */
const inGame = (change: (name: string) => Set = () => SET) =>
    Object.fromEntries(
        NAMES.map((name, i) => [
            name,
            { displayName: name, rank: i + 1, usage: 0, ...change(name) },
        ]),
    );
/** Smogon's shape: ids, and weights that add up to the Pokémon's total. */
const ladder = (idOf: (name: string) => string = toID) =>
    Object.fromEntries(
        NAMES.map((name, i) => [
            name,
            {
                usage: 0.5 - i / 100,
                ...Object.fromEntries(
                    Object.entries(SET).map(([part, tally]) => [
                        part,
                        Object.fromEntries(
                            Object.entries(tally).map(([key, percent]) => [
                                part === "Spreads" ? key : idOf(key),
                                percent * 12.5,
                            ]),
                        ),
                    ]),
                ),
            },
        ]),
    );
const checkInGame = (data: Record<string, object>) =>
    checkUsage(IN_GAME, IN_GAME_KEY, { usageKind: "rank" }, data);

describe("the check on fetched statistics", () => {
    // The tools cache what they read for a few minutes; start each test after that.
    let now = Date.now();
    beforeEach(() => {
        now += 60 * 60 * 1_000;
        mock.restoreAll();
        mock.method(Date, "now", () => now);
    });

    it("accepts both sources' shapes", async () => {
        assert.deepEqual(await checkInGame(inGame()), { problems: [], warnings: [] });
        const smogon = await checkUsage(LADDER, LADDER_KEY, {}, ladder());
        assert.deepEqual(smogon, { problems: [], warnings: [] });
    });

    it("refuses names where the tools expect ids, the December 2026 failure", async () => {
        const { problems } = await checkUsage(
            LADDER,
            LADDER_KEY,
            {},
            ladder((name) => name),
        );
        assert.ok(problems.some((p) => /items are unknown: .*Sitrus Berry/.test(p)));
        assert.ok(problems.some((p) => /moves are unknown/.test(p)));
    });

    it("refuses data that lost a part of every set", async () => {
        const { Items: _, ...rest } = SET;
        const { problems } = await checkInGame(inGame(() => rest as Set));
        assert.ok(problems.includes("no items are recorded for any Pokémon"));
        assert.ok(problems.some((p) => /10 of 10 of the most used .*no items/.test(p)));
    });

    it("refuses shares that aren't percentages", async () => {
        const { problems } = await checkInGame(
            inGame(() => ({ ...SET, Moves: { ...SET.Moves, Protect: 9_500 } })),
        );
        assert.ok(problems.some((p) => /moves over 100%/.test(p)));
    });

    it("only warns about one new name or one missing set", async () => {
        const data = inGame((name) => {
            if (name === "Aggron") return {};
            if (name === "Garchomp") return { ...SET, Moves: { ...SET.Moves, "Brand New": 5 } };
            return SET;
        });
        const { problems, warnings } = await checkInGame({
            ...data,
            Newmon: { displayName: "Newmon", rank: 11, usage: 0, ...SET },
        });
        assert.deepEqual(problems, []);
        assert.ok(warnings.some((w) => /1 of 11 Pokémon names are unknown: Newmon/.test(w)));
        assert.ok(warnings.some((w) => /moves are unknown: brandnew/.test(w)));
        assert.ok(warnings.some((w) => /Aggron/.test(w)));
    });
});

describe("the check on Pokémon below the most used", () => {
    it("notices records that lost part of their set, and accepts ones with none", async () => {
        mock.restoreAll();
        mock.method(Date, "now", () => 4_000_000_000_000);
        const { Spreads: _, ...rest } = SET;
        const { problems, warnings } = await checkInGame({
            ...inGame(),
            Pikachu: { displayName: "Pikachu", rank: 25, usage: 0, ...rest },
            Ditto: { displayName: "Ditto", rank: 26, usage: 0 },
        });
        assert.deepEqual(problems, []);
        assert.ok(warnings.some((w) => /records have only part of a set: Pikachu$/.test(w)));
    });
});

describe("usageKvEntries", () => {
    it("writes one key per Pokémon and an index, with ranks only for rank data", () => {
        const { pokemon, index } = usageKvEntries(IN_GAME_KEY, { usageKind: "rank" }, inGame());
        assert.equal(pokemon.length, NAMES.length);
        assert.equal(pokemon[9].key, `${IN_GAME_KEY}:rotomwash`);
        assert.equal(JSON.parse(pokemon[9].value).displayName, "Rotom-Wash");
        assert.equal(index.key, `${IN_GAME_KEY}:_index`);
        assert.equal(JSON.parse(index.value).ranks["Rotom-Wash"], 10);
        const smogon = JSON.parse(usageKvEntries(LADDER_KEY, {}, ladder()).index.value);
        assert.equal(smogon.version, 2);
        assert.equal("ranks" in smogon, false);
        assert.equal(smogon.pokemon.Incineroar, 0.5);
    });
});
