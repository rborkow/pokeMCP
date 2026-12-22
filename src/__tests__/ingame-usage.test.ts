/**
 * The usage and matchup tools over in-game (MunchStats) data, in the shape
 * production stores. Records are built by the ingestion's own normalizer, from
 * made-up numbers: display names for keys, a rank instead of a percentage, and
 * each Mega Evolution counted with its base Pokémon.
 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
    type MunchstatsApiResponse,
    normalizeMunchstatsSnapshot,
} from "../../scripts/lib/munchstats.js";
import { findCounters } from "../connector/counters.js";
import {
    calculateDamage,
    checkTeamThreats,
    loadTypical,
    playedForm,
} from "../connector/matchup.js";
import { validateTeam } from "../connector/team.js";
import {
    getChecksAndCounters,
    getPokemonUsage,
    getTeammates,
    getTopUsage,
} from "../connector/usage.js";
import { getAbility, getPokemon, toID } from "../data-loader.js";
import { megaRecord } from "../ingame-records.js";
import type { MegaForm } from "../regulations/mega-data.js";
import { getRegulation } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { useInGameUsage } from "./helpers/in-game-usage.js";

const FORMAT = "champions-regmd";
const EARLIER = "champions-regmc";
useInGameUsage(getRegulation(FORMAT) as RegulationSet);
const EARLIER_KEY = getRegulation(EARLIER)?.showdownFormatId as string;

type List = [string, string][];
interface Detail {
    abilities: List;
    items: List;
    moves: List;
    nature: string;
    spread: string;
}
const NAMES = [
    "Incineroar",
    "Charizard",
    "Latias",
    "Froslass",
    "Kingambit",
    "Garchomp",
    "Volcarona",
    "Gyarados",
    "Sneasler",
    "Tyranitar",
    "Aggron",
    "Latios",
];
const DETAILS: Record<string, Detail> = {
    Incineroar: {
        abilities: [
            ["Intimidate", "99.0"],
            ["Blaze", "1.0"],
        ],
        items: [
            ["Sitrus Berry", "60.0"],
            ["Safety Goggles", "20.0"],
        ],
        moves: [
            ["Fake Out", "99.0"],
            ["Flare Blitz", "90.0"],
            ["Parting Shot", "80.0"],
        ],
        nature: "Careful",
        spread: "32/2/0/0/32/0",
    },
    Charizard: {
        abilities: [
            ["Blaze", "70.0"],
            ["Solar Power", "30.0"],
        ],
        items: [
            ["Charizardite Y", "96.0"],
            ["Charizardite X", "3.0"],
        ],
        moves: [
            ["Heat Wave", "95.0"],
            ["Solar Beam", "70.0"],
            ["Protect", "90.0"],
        ],
        nature: "Timid",
        spread: "2/0/0/32/0/32",
    },
    Tyranitar: {
        abilities: [["Sand Stream", "99.0"]],
        items: [["Tyranitarite", "80.0"]],
        moves: [["Rock Slide", "90.0"]],
        nature: "Adamant",
        spread: "32/32/2/0/0/0",
    },
    // A minority Mega with no earlier record.
    Aggron: {
        abilities: [["Sturdy", "90.0"]],
        items: [
            ["Leftovers", "60.0"],
            ["Aggronite", "20.0"],
        ],
        moves: [["Heavy Slam", "90.0"]],
        nature: "Impish",
        spread: "32/2/32/0/0/0",
    },
    // The stone is its most common item, but most sets hold something else.
    Latios: {
        abilities: [["Levitate", "100.0"]],
        items: [
            ["Latiosite", "29.0"],
            ["Haban Berry", "25.0"],
            ["Life Orb", "20.0"],
        ],
        moves: [["Draco Meteor", "90.0"]],
        nature: "Timid",
        spread: "2/0/0/32/0/32",
    },
    // Mostly played without Mega Evolving.
    Gyarados: {
        abilities: [["Intimidate", "95.0"]],
        items: [
            ["Sitrus Berry", "70.0"],
            ["Gyaradosite", "10.0"],
        ],
        moves: [["Waterfall", "90.0"]],
        nature: "Careful",
        spread: "32/2/0/0/32/0",
    },
    Sneasler: {
        abilities: [["Unburden", "80.0"]],
        items: [["White Herb", "60.0"]],
        moves: [["Close Combat", "99.0"]],
        nature: "Jolly",
        spread: "2/32/0/0/0/32",
    },
    // Its own stone is misread as another species'.
    Latias: {
        abilities: [["Levitate", "100.0"]],
        items: [
            ["Altarianite", "59.0"],
            ["Leftovers", "10.0"],
        ],
        moves: [["Draco Meteor", "80.0"]],
        nature: "Timid",
        spread: "2/0/0/32/0/32",
    },
    Froslass: {
        abilities: [["Cursed Body", "90.0"]],
        items: [["Froslassite", "80.0"]],
        moves: [
            ["Blizzard", "95.0"],
            ["Shadow Ball", "80.0"],
        ],
        nature: "Timid",
        spread: "2/0/0/32/0/32",
    },
    Kingambit: {
        abilities: [["Defiant", "90.0"]],
        items: [["Black Glasses", "50.0"]],
        moves: [
            ["Sucker Punch", "95.0"],
            ["Kowtow Cleave", "90.0"],
        ],
        nature: "Adamant",
        spread: "32/32/2/0/0/0",
    },
};

const seed = {
    pokemon_names: NAMES.map((name, i) => [name, `#${i + 1}`]),
} as unknown as MunchstatsApiResponse;
const snapshot = normalizeMunchstatsSnapshot({
    regulationId: FORMAT,
    munchstatsFormatId: "test",
    seed,
    details: new Map(
        Object.entries(DETAILS).map(([name, d]) => [
            name,
            {
                abilities_list: d.abilities,
                items_list: d.items,
                moves_list: d.moves,
                natures_list: [[d.nature, "80.0"]],
                spreads_list: [[d.spread, "40.0"]],
                teammates_list: [["Garchomp", "#1"]],
            } as unknown as MunchstatsApiResponse,
        ]),
    ),
    fetchedAt: "2026-12-14T00:00:00.000Z",
});

const kv = new Map<string, unknown>();
const records = snapshot.data.data;
kv.set(`munchstats:${FORMAT}:_index`, {
    version: 2,
    info: snapshot.data.info,
    pokemon: Object.fromEntries(Object.keys(records).map((name) => [name, 0])),
    ranks: Object.fromEntries(Object.entries(records).map(([name, r]) => [name, r.rank])),
});
for (const [name, record] of Object.entries(records)) {
    kv.set(`munchstats:${FORMAT}:${toID(name)}`, record);
}
// The regulation before, as Smogon publishes it.
kv.set(`${EARLIER_KEY}:_index`, {
    version: 2,
    info: { metagame: EARLIER_KEY },
    pokemon: { Kingambit: 0.4, Volcarona: 0.05, "Charizard-Mega-X": 0.01 },
});
kv.set(`${EARLIER_KEY}:kingambit`, {
    displayName: "Kingambit",
    usage: 0.4,
    Abilities: { defiant: 100 },
    "Checks and Counters": { Garchomp: { n: 400, p: 0.6, d: 0.03 } },
});
kv.set(`${EARLIER_KEY}:volcarona`, {
    displayName: "Volcarona",
    usage: 0.05,
    Abilities: { flamebody: 100 },
    Items: { sitrusberry: 100 },
    Moves: { heatwave: 100 },
    Spreads: { "Modest:32/0/2/32/0/0": 100 },
});
kv.set(`${EARLIER_KEY}:charizardmegax`, {
    displayName: "Charizard-Mega-X",
    usage: 0.01,
    Abilities: { toughclaws: 100 },
    Items: { charizarditex: 100 },
    Moves: { flareblitz: 100 },
    Spreads: { "Jolly:2/32/0/0/0/32": 100 },
});
kv.set(`${EARLIER_KEY}:gyaradosmega`, {
    displayName: "Gyarados-Mega",
    usage: 0.01,
    Abilities: { moldbreaker: 100 },
    Items: { gyaradosite: 100 },
    Moves: { waterfall: 100 },
    Spreads: { "Adamant:2/32/0/0/0/32": 100 },
});
kv.set(`${EARLIER_KEY}:sneasler`, {
    displayName: "Sneasler",
    usage: 0.2,
    Abilities: { poisontouch: 100 },
    Items: { focussash: 100 },
    Moves: { direclaw: 100 },
    Spreads: { "Adamant:2/32/0/0/0/32": 100 },
});
const legality = getRegulation(FORMAT)?.legalityKvKey as string;
kv.set(legality, {
    regulationId: FORMAT,
    fetchedAt: "2026-12-02",
    sourceUrl: "https://example.test",
    version: 1,
    pokemon: NAMES,
});
const env = {
    POKEMON_STATS: { get: async (key: string) => kv.get(key) ?? null },
} as unknown as Env;

// Each tool has its own result shape.
async function run(outcome: any): Promise<{ data: any; text: string }> {
    const settled = await outcome;
    assert.equal(settled.ok, true, settled.message ?? settled.error);
    return settled;
}

const damage = (attacker: object, move: string) =>
    run(
        calculateDamage(
            {
                attacker,
                defender: {
                    pokemon: "Garchomp",
                    nature: "Jolly",
                    statPoints: {},
                    ability: "Rough Skin",
                    item: "none",
                },
                move,
                format: FORMAT,
            } as never,
            env,
        ),
    );

// First, before another test caches the set.
it("does not borrow or cache an earlier set when reading the current one fails", async () => {
    let failing = true;
    const flaky = {
        POKEMON_STATS: {
            get: async (key: string) => {
                if (failing && key === `munchstats:${FORMAT}:sneasler`) throw new Error("boom");
                return kv.get(key) ?? null;
            },
        },
    } as unknown as Env;
    const regulation = getRegulation(FORMAT) as RegulationSet;
    assert.equal(await loadTypical("Sneasler", regulation, flaky), null);
    failing = false;
    const typical = await loadTypical("Sneasler", regulation, flaky);
    assert.equal(typical?.borrowed, false);
    assert.equal(typical?.spread?.nature, "Jolly");
});

describe("default sets from in-game data", () => {
    it("reads abilities, items and spreads recorded by display name", async () => {
        const { data } = await damage({ pokemon: "Incineroar" }, "Flare Blitz");
        assert.equal(data.attacker.ability, "Intimidate");
        assert.equal(data.attacker.item, "Sitrus Berry");
        assert.equal(data.attacker.nature, "Careful");
    });

    it("gives a Mega Evolution its base Pokémon's spread and its own ability and stone", async () => {
        const { data } = await damage({ pokemon: "Charizard-Mega-Y" }, "Heat Wave");
        assert.equal(data.attacker.ability, "Drought");
        assert.equal(data.attacker.item, "Charizardite Y");
        assert.equal(data.attacker.nature, "Timid");
        assert.equal(data.attacker.statPoints.spa, 32);
        assert.match(
            data.assumptions.join("\n"),
            /counts Charizard and its Mega Evolutions together/,
        );

        const froslass = await damage({ pokemon: "Froslass-Mega" }, "Blizzard");
        assert.equal(froslass.data.attacker.ability, "Snow Warning");
    });

    it("takes a less common Mega's set from the earlier regulation, and says so", async () => {
        const { data } = await damage({ pokemon: "Charizard-Mega-X" }, "Flare Blitz");
        assert.equal(data.attacker.nature, "Jolly");
        assert.match(
            data.assumptions.join("\n"),
            /M-C usage, because .*M-D has too few sets for it/,
        );
    });

    it("does the same for an only Mega that most of its sets do not become", async () => {
        const { data } = await damage({ pokemon: "Gyarados-Mega" }, "Waterfall");
        assert.equal(data.attacker.nature, "Adamant");
        assert.match(data.assumptions.join("\n"), /M-C usage, because/);
    });

    it("takes a set from the earlier regulation when the Pokémon ranks too low for one", async () => {
        const { data } = await damage({ pokemon: "Volcarona" }, "Heat Wave");
        assert.equal(data.attacker.nature, "Modest");
        assert.match(data.assumptions.join("\n"), /M-C usage, because/);
    });

    it("checks a team against the forms the ranked Pokémon are played in", async () => {
        const { data, text } = await run(
            checkTeamThreats(
                {
                    team: [
                        {
                            pokemon: "Garchomp",
                            nature: "Jolly",
                            statPoints: {},
                            moves: ["Earthquake"],
                        },
                    ],
                    limit: 5,
                    format: FORMAT,
                } as never,
                env,
            ),
        );
        assert.deepEqual(
            data.threats.map((t: { pokemon: string }) => t.pokemon),
            ["Incineroar", "Charizard-Mega-Y", "Latias-Mega", "Froslass-Mega", "Kingambit"],
        );
        // A new field would break clients that validate rows against a cached schema.
        assert.ok(data.threats.every((t: object) => !("rank" in t)));
        assert.match(data.assumptions.join("\n"), /Incineroar #1, Charizard-Mega-Y #2/);
        for (const threat of data.threats) assert.equal(threat.usagePercent, null);
        assert.match(text, /#2 in-game/);
        assert.doesNotMatch(text, /0% usage/);
    });
});

it("find_counters suggests played forms with their in-game ranks", async () => {
    const { data, text } = await run(
        findCounters(
            {
                threat: {
                    pokemon: "Garchomp",
                    nature: "Jolly",
                    statPoints: {},
                    moves: ["Earthquake"],
                    item: "none",
                    ability: "Rough Skin",
                },
                format: FORMAT,
            } as never,
            env,
        ),
    );
    assert.ok(data.suggestions.length > 0);
    assert.ok(data.suggestions.every((row: object) => !("rank" in row)));
    assert.match(
        data.assumptions.join("\n"),
        /in-game usage ranks .*#\d+; usagePercent 0 means unknown/,
    );
    assert.match(text, /In-game rank: #\d+/);
    assert.doesNotMatch(text, /Usage: 0%/);
});

it("retries a failed read, so a passing failure doesn't change the form or the set", async () => {
    let failures = 1;
    const flaky = {
        POKEMON_STATS: {
            get: async (key: string) => {
                if (key === `munchstats:${FORMAT}:tyranitar` && failures-- > 0)
                    throw new Error("x");
                return kv.get(key) ?? null;
            },
        },
    } as unknown as Env;
    const regulation = getRegulation(FORMAT) as RegulationSet;
    assert.equal(await playedForm("Tyranitar", regulation, flaky), "Tyranitar-Mega");
});

it("says when a Mega's only recorded sets mostly belong to other forms", async () => {
    const { data } = await damage({ pokemon: "Aggron-Mega" }, "Heavy Slam");
    assert.equal(data.attacker.nature, "Impish");
    assert.match(data.assumptions.join("\n"), /mostly sets that do not become this Mega/);
    const threats = await run(
        checkTeamThreats(
            {
                team: [
                    { pokemon: "Garchomp", nature: "Jolly", statPoints: {}, moves: ["Earthquake"] },
                ],
                threats: ["Aggron-Mega"],
                format: FORMAT,
            } as never,
            env,
        ),
    );
    assert.match(threats.data.assumptions.join("\n"), /mostly sets that do not become this Mega/);
});

it("plays a Pokémon unevolved when its top item is a stone most sets do not hold", async () => {
    const regulation = getRegulation(FORMAT) as RegulationSet;
    assert.equal(await playedForm("Latios", regulation, env), "Latios");
    const { data } = await damage({ pokemon: "Latios" }, "Draco Meteor");
    assert.equal(data.attacker.item, "Haban Berry");
    assert.match(data.assumptions.join("\n"), /leaving out its Mega Stone/);
});

it("keeps only the rank of a Mega whose record has no items", () => {
    const form = getRegulation(FORMAT)?.megaForms.find((f) => f.megaName === "Aggron-Mega");
    const record = megaRecord(
        { displayName: "Aggron", usage: 0, rank: 9, Moves: { heavyslam: 90 }, Teammates: { X: 1 } },
        form as MegaForm,
    );
    assert.deepEqual(record, { displayName: "Aggron-Mega", usage: 0, rank: 9 });
});

describe("usage tools over in-game data", () => {
    it("reads a Mega Evolution out of its base Pokémon's record", async () => {
        const { data } = await run(
            getPokemonUsage({ pokemon: "Charizard-Mega-Y", format: FORMAT }, env),
        );
        assert.equal(data.pokemon, "Charizard-Mega-Y");
        assert.deepEqual(data.abilities, [{ name: "Drought", percent: 100 }]);
        assert.match(data.notice, /96% of its sets hold this Mega's stone/);
    });

    it("reads a misread Mega Stone as the holder's own", async () => {
        const { data } = await run(getPokemonUsage({ pokemon: "Latias", format: FORMAT }, env));
        assert.deepEqual(data.items[0], { name: "Latiasite", percent: 59 });
    });

    it("says a Mega Evolution's teammates are its base Pokémon's too", async () => {
        const { data } = await run(
            getTeammates({ pokemon: "Charizard-Mega-X", format: FORMAT }, env),
        );
        assert.match(data.notice, /teammates of all of them\. 3% of its sets/);
    });

    it("explains that a rank is not a percentage", async () => {
        const { data } = await run(getTopUsage({ format: FORMAT } as never, env));
        assert.match(data.notice, /in-game rankings, which don't include percentages yet/);
    });

    it("answers checks and counters from Smogon's newest regulation, and says so", async () => {
        const { data } = await run(
            getChecksAndCounters({ pokemon: "Kingambit", format: FORMAT }, env),
        );
        assert.equal(data.format, EARLIER);
        assert.equal(data.requestedFormat, FORMAT);
        assert.equal(data.checks[0].name, "Garchomp");
        assert.match(data.notice, /has not published checks-and-counters data/);
    });
});

describe("Champions Mega abilities", () => {
    it("has a display name for every regulation Mega's ability", () => {
        for (const form of getRegulation(FORMAT)?.megaForms ?? []) {
            if (!form.postMegaAbility) continue;
            assert.equal(
                getAbility(form.postMegaAbility)?.name,
                form.postMegaAbility,
                form.megaName,
            );
        }
        assert.equal(getPokemon("Meganium-Mega")?.abilities[0], "Mega Sol");
    });

    it("validate_team accepts a Mega with its own ability", async () => {
        const { data } = await run(
            validateTeam(
                {
                    team: [
                        {
                            pokemon: "Froslass-Mega",
                            ability: "Snow Warning",
                            item: "Froslassite",
                            moves: ["Blizzard"],
                        },
                    ],
                    format: FORMAT,
                } as never,
                env,
            ),
        );
        assert.doesNotMatch(data.errors.join("\n"), /cannot have ability/);
    });
});

describe("abilities of the Pokémon Regulation M-D added", () => {
    it("accepts every ability they can have", async () => {
        for (const [pokemon, ability] of [
            ["Zangoose", "Toxic Boost"],
            ["Porygon-Z", "Download"],
            ["Flamigo", "Costar"],
            ["Dondozo", "Water Veil"],
            ["Tatsugiri", "Storm Drain"],
        ]) {
            const { data } = await run(
                calculateDamage(
                    {
                        attacker: { pokemon: "Kingambit" },
                        defender: {
                            pokemon,
                            ability,
                            nature: "Bold",
                            statPoints: {},
                            item: "none",
                        },
                        move: "Sucker Punch",
                        format: FORMAT,
                    } as never,
                    env,
                ),
            );
            assert.equal(data.defender.ability, ability);
        }
    });
});

it("the weekly run collects as many Pokémon's sets as the script's default", () => {
    const workflow = readFileSync(".github/workflows/update-munchstats.yml", "utf8");
    const script = readFileSync("scripts/fetch-munchstats.ts", "utf8");
    const scripted = /env\.TOP_N \?\? (\d+)/.exec(script)?.[1];
    assert.ok(scripted);
    assert.match(workflow, new RegExp(`top_n:[\\s\\S]*?default: "${scripted}"`));
    assert.ok(workflow.includes(`inputs.top_n || '${scripted}'`));
});
