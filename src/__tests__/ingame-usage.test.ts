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
import { calculateDamage, checkTeamThreats } from "../connector/matchup.js";
import { validateTeam } from "../connector/team.js";
import { getChecksAndCounters, getPokemonUsage, getTopUsage } from "../connector/usage.js";
import { getAbility, getPokemon, toID } from "../data-loader.js";
import { getRegulation } from "../regulations/registry.js";

const FORMAT = "champions-regmd";
const EARLIER = "champions-regmc";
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
        assert.match(data.assumptions.join("\n"), /M-C usage, because .*M-D has no sets for it/);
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
            data.threats.map((t: { pokemon: string; rank: number }) => [t.pokemon, t.rank]),
            [
                ["Incineroar", 1],
                ["Charizard-Mega-Y", 2],
                ["Latias-Mega", 3],
                ["Froslass-Mega", 4],
                ["Kingambit", 5],
            ],
        );
        for (const threat of data.threats) assert.equal(threat.usagePercent, null);
        assert.match(text, /#2 in-game/);
        assert.doesNotMatch(text, /0% usage/);
    });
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

    it("explains that a rank is not a percentage", async () => {
        const { data } = await run(getTopUsage({ format: FORMAT } as never, env));
        assert.match(data.notice, /publishes ranks, not usage percentages/);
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
