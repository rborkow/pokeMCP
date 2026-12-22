import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
    type MunchstatsApiResponse,
    normalizeMunchstatsSnapshot,
} from "../../scripts/lib/munchstats.js";
import { calculateDamage } from "../connector/matchup.js";
import { canonicalPokemonName } from "../connector/names.js";
import { lookupPokemon } from "../connector/pokemon.js";
import { validateTeam } from "../connector/team.js";
import { getPokemonUsage } from "../connector/usage.js";
import { getPokedex, toID } from "../data-loader.js";
import { getRegulation } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { useInGameUsage } from "./helpers/in-game-usage.js";

const IN_GAME = "champions-regmd";
const SMOGON = "champions-regmc";
useInGameUsage(getRegulation(IN_GAME) as RegulationSet);

/** Rotom-Wash's sets in both stored shapes: Smogon's for Reg M-C, in-game for Reg M-D. */
function usageEnv(): Env {
    const row = (name: string, share: string) => [name, share] as [string, string];
    const seed = {
        pokemon_names: [
            ["Rotom-Wash", "#1"],
            ["Garchomp", "#2"],
        ],
    } as unknown as MunchstatsApiResponse;
    const detail = {
        abilities_list: [row("Levitate", "100.0")],
        items_list: [row("Leftovers", "60.0")],
        moves_list: [row("Hydro Pump", "95.0")],
        natures_list: [row("Modest", "70.0")],
        spreads_list: [row("32/0/0/32/0/2", "40.0")],
    } as unknown as MunchstatsApiResponse;
    const inGame = normalizeMunchstatsSnapshot({
        regulationId: IN_GAME,
        munchstatsFormatId: "test",
        seed,
        details: new Map([["Rotom-Wash", detail]]),
    }).data;
    const smogonId = getRegulation(SMOGON)?.showdownFormatId;
    const smogon = {
        displayName: "Rotom-Wash",
        usage: 0.2,
        Abilities: { levitate: 100 },
        Items: { sitrusberry: 100 },
        Moves: { hydropump: 100 },
        Spreads: { "Calm:32/0/0/2/32/0": 100 },
        Teammates: {},
    };
    const kv = new Map<string, unknown>([
        [
            `munchstats:${IN_GAME}:_index`,
            {
                version: 2,
                info: inGame.info,
                ranks: { "Rotom-Wash": 1, Garchomp: 2 },
                pokemon: { "Rotom-Wash": 0, Garchomp: 0 },
            },
        ],
        [`munchstats:${IN_GAME}:rotomwash`, inGame.data["Rotom-Wash"]],
        [`${smogonId}:_index`, { info: {}, pokemon: { "Rotom-Wash": 0.2 } }],
        [`${smogonId}:rotomwash`, smogon],
        [
            `${IN_GAME}:_legality`,
            {
                regulationId: IN_GAME,
                pokemon: ["Rotom-Wash", "Ninetales-Alola"],
                fetchedAt: "2026-12-01",
                sourceUrl: "test",
                version: 1,
            },
        ],
    ]);
    return { POKEMON_STATS: { get: async (key: string) => kv.get(key) ?? null } } as unknown as Env;
}

const target = { pokemon: "Garchomp", nature: "Hardy", ability: "Rough Skin", item: "none" };
const attack = (attacker: Record<string, unknown>, move: string, format = IN_GAME) =>
    calculateDamage(
        { attacker: attacker as any, defender: target, move, format },
        usageEnv(),
    ) as Promise<any>;

describe("canonicalPokemonName", () => {
    it("leaves every name the Pokédex has alone, apart from look-alike forms", () => {
        for (const species of Object.values(getPokedex())) {
            const expected =
                species.isCosmeticForme && species.baseSpecies !== "Tatsugiri"
                    ? species.baseSpecies
                    : species.name;
            assert.equal(toID(canonicalPokemonName(species.name)), toID(expected ?? ""));
        }
    });

    it("reads the games' word order, short names and base-form names", () => {
        const cases: Record<string, string> = {
            "Alolan Ninetales": "Ninetales-Alola",
            "Hisuian Arcanine": "Arcanine-Hisui",
            "Galarian Slowking": "Slowking-Galar",
            "Wash Rotom": "Rotom-Wash",
            "Rotom-W": "Rotom-Wash",
            "Landorus-T": "Landorus-Therian",
            "Goodra-H": "Goodra-Hisui",
            "Tauros Paldean Aqua Breed": "Tauros-Paldea-Aqua",
            "Aegislash (Blade Forme)": "Aegislash-Blade",
            "Basculegion-Male": "Basculegion",
            "Meowstic♀": "Meowstic-F",
            "Lycanroc-Midday": "Lycanroc",
            "Palafin-Zero": "Palafin",
            "Gastrodon-East": "Gastrodon",
            "Charizard-Y": "Charizard-Mega-Y",
            "Meowstic-Mega": "Meowstic-F-Mega",
            "Floette-Eternal-Mega": "Floette-Mega",
            Flabébé: "Flabebe",
        };
        for (const [input, expected] of Object.entries(cases)) {
            assert.equal(canonicalPokemonName(input), expected, input);
        }
    });

    it("does not guess when a spelling could mean several Pokémon, or none", () => {
        // Rotom-Frost or Rotom-Fan; three Paldean Tauros; a Gigantamax form.
        for (const input of [
            "Rotom-F",
            "Paldean Tauros",
            "Charizard-G",
            "Notapokemon",
            "Garchomp-Y",
        ]) {
            assert.equal(canonicalPokemonName(input), input);
        }
    });

    it("suggests the forms an ambiguous name could mean", () => {
        const result = lookupPokemon({ pokemon: "Paldean Tauros" });
        assert.ok(result.ok === false);
        assert.match(
            result.message,
            /Tauros-Paldea-Combat, Tauros-Paldea-Blaze, Tauros-Paldea-Aqua/,
        );
    });
});

describe("a spelling variant reaches every lookup", () => {
    for (const format of [IN_GAME, SMOGON]) {
        it(`gives the same calculation as the usual name (${format})`, async () => {
            const usual = await attack({ pokemon: "Rotom-Wash" }, "Hydro Pump", format);
            const variant = await attack({ pokemon: "Wash Rotom" }, "Hydro Pump", format);
            assert.ok(usual.ok && variant.ok);
            assert.deepEqual(variant.data.attacker, usual.data.attacker);
            assert.notEqual(usual.data.attacker.nature, "Hardy", "the usage set was found");
            // The one difference: the result says how it read the name.
            assert.deepEqual(
                variant.data.assumptions.filter((a: string) => !a.includes("read as")),
                usual.data.assumptions,
            );
            assert.ok(variant.data.assumptions.includes('"Wash Rotom" read as Rotom-Wash'));
        });
    }

    it("works for usage and team validation", async () => {
        const usage: any = await getPokemonUsage(
            { pokemon: "Rotom-W", format: IN_GAME },
            usageEnv(),
        );
        assert.equal(usage.data?.pokemon, "Rotom-Wash", usage.message);
        const team: any = await validateTeam(
            { team: [{ pokemon: "Wash Rotom" }, { pokemon: "Alolan Ninetales" }], format: IN_GAME },
            usageEnv(),
        );
        assert.ok(team.ok, team.message);
        assert.deepEqual(
            team.data?.members.map((m: any) => [m.pokemon, m.status]),
            [
                ["Rotom-Wash", "allowed"],
                ["Ninetales-Alola", "allowed"],
            ],
        );
    });
});

describe("names a calculation doesn't take", () => {
    const failure = async (attacker: Record<string, unknown>, move = "Hydro Pump") => {
        const result = await attack({ pokemon: "Rotom-Wash", ...attacker }, move);
        assert.equal(result.ok, false);
        return [result.reason, result.message] as [string, string];
    };

    it("tells a real item, move, ability or Pokémon outside Champions from a wrong name", async () => {
        for (const args of [
            [{ item: "Eviolite" }],
            [{ ability: "Hadron Engine" }],
            [{}, "Ivy Cudgel"],
            [{ pokemon: "Landorus-T" }],
        ] as [Record<string, unknown>, string?][]) {
            const [reason, message] = await failure(...args);
            assert.equal(reason, "not_in_champions");
            assert.match(message, /is not in Pokémon Champions' battle data/);
        }
    });

    it("never swaps a form the calculator lacks for its different base Pokémon", async () => {
        for (const pokemon of ["Qwilfish-Hisui", "Hisuian Qwilfish", "Galarian Mr. Mime"]) {
            assert.equal((await failure({ pokemon }))[0], "not_in_champions", pokemon);
        }
    });

    it("records which kind of name was wrong and suggests full names", async () => {
        const [itemReason, itemMessage] = await failure({ item: "Sitrus" });
        assert.equal(itemReason, "unknown_item");
        assert.match(itemMessage, /Did you mean Sitrus Berry\?/);
        assert.equal((await failure({ ability: "Notanability" }))[0], "unknown_ability");
        assert.equal((await failure({ nature: "Grumpy" }))[0], "unknown_nature");
        assert.equal((await failure({}, "Notamove"))[0], "unknown_move");
        assert.equal((await failure({ pokemon: "Notapokemon" }))[0], "unknown_pokemon");
        assert.equal((await failure({ pokemon: "ガオガエン" }))[0], "non_english_name");
    });

    it("takes renamed moves and notes that repeat what the entry says", async () => {
        const named = async (move: string) =>
            (await attack({ pokemon: "Garchomp" }, move)).data.move;
        assert.deepEqual(await named("Vice Grip"), await named("Vise Grip"));
        assert.deepEqual(await named("Flare Blitz (Fire)"), await named("Flare Blitz"));
        // Weather changes this move's type, so the note asks for something else.
        assert.equal((await failure({}, "Weather Ball (Fire)"))[0], "unknown_move");
    });
});
