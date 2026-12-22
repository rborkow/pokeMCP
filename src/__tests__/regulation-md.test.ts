/**
 * Regulation M-D (2026-12-02): its registration, the split between the
 * regulation in effect and the newest one with usage statistics, the moves the
 * December 2026 balance update added, and the calculator data M-D needs before
 * `@smogon/calc` ships it.
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { CHAMPIONS_LEARNSET_ADDITIONS } from "../champions-learnsets.js";
import {
    CALC_ITEM_ADDITIONS,
    CALC_SPECIES_ADDITIONS,
    championsGeneration,
} from "../connector/champions-calc.js";
import {
    getCurrentRegulation,
    getDefaultUsageRegulation,
    resolveRegulation,
    resolveUsageRegulation,
    usageRegulationFor,
} from "../connector/formats.js";
import { calculateDamage, loadCalc, usageSource } from "../connector/matchup.js";
import { lookupPokemon, resolvePokemon, validateMoveset } from "../connector/pokemon.js";
import { validateTeam } from "../connector/team.js";
import { getFullLearnset, toID } from "../data-loader.js";
import { getLatestStatsRegulation, getRegulation } from "../regulations/registry.js";
import type { LegalityKvBlob, RegulationSet } from "../regulations/types.js";

const REGMC = getRegulation("champions-regmc") as RegulationSet;
const REGMD = getRegulation("champions-regmd") as RegulationSet;

function envWithLegality(regulation: RegulationSet, pokemon: string[]): Env {
    const blob: LegalityKvBlob = {
        regulationId: regulation.id,
        fetchedAt: "2026-12-02T00:00:00.000Z",
        sourceUrl: "https://example.test/pokemon.html",
        version: 1,
        pokemon,
    };
    return {
        POKEMON_STATS: {
            async get(key: string, options?: { type?: string }) {
                if (key !== regulation.legalityKvKey) return null;
                return options?.type === "json" ? blob : JSON.stringify(blob);
            },
        },
    } as unknown as Env;
}

describe("Regulation M-D registration", () => {
    it("takes over from M-C on M-C's end date", () => {
        assert.ok(REGMD);
        assert.equal(REGMD.startDate, REGMC.endDate);
        assert.equal(REGMD.endDate, "2027-03-02");
        assert.equal(REGMD.limitlessFormatId, "M-D");
        assert.equal(REGMD.legalityKvKey, "champions-regmd:_legality");
        assert.match(
            REGMD.officialLegalityUrl ?? "",
            /^https:\/\/web-view\.app\.pokemonchampions\.jp\//,
        );
    });

    it("allows M-C's Megas plus Mega Latias, Latios, Heatran and Tatsugiri", () => {
        const md = new Set(REGMD.megaForms.map((m) => m.megaName));
        for (const mega of REGMC.megaForms) assert.ok(md.has(mega.megaName), mega.megaName);
        for (const name of [
            "Latias-Mega",
            "Latios-Mega",
            "Heatran-Mega",
            "Tatsugiri-Curly-Mega",
            "Tatsugiri-Droopy-Mega",
            "Tatsugiri-Stretchy-Mega",
        ]) {
            assert.ok(md.has(name), `${name} missing from M-D`);
        }
        assert.equal(REGMD.megaForms.length, REGMC.megaForms.length + 6);
    });

    it("gives the new Megas the types and stats both Showdown and the calculator agree on", () => {
        const heatran = REGMD.megaForms.find((m) => m.megaName === "Heatran-Mega");
        assert.equal(heatran?.megaStone, "Heatranite");
        assert.deepEqual(heatran?.postMegaTypes, ["Fire", "Steel"]);
        assert.equal(heatran?.postMegaBaseStats?.spa, 175);
        const droopy = REGMD.megaForms.find((m) => m.megaName === "Tatsugiri-Droopy-Mega");
        assert.equal(droopy?.basePokemon, "Tatsugiri");
        assert.equal(droopy?.postMegaAbility, "Special Order");
        assert.equal(droopy?.megaStone, "Tatsugirinite");
    });

    it("defaults usage statistics to M-D via MunchStats before Smogon publishes", () => {
        if (REGMD.showdownFormatId) {
            assert.equal(REGMD.showdownFormatId, "gen9championsvgc2026regmd");
        } else {
            assert.equal(REGMD.munchstatsFormatId, "championsdoubles");
        }
        assert.equal(getLatestStatsRegulation()?.id, "champions-regmd");
    });
});

describe("default formats", () => {
    const reg = (id: string, startDate: string, stats: boolean) =>
        ({
            ...REGMC,
            id,
            startDate,
            showdownFormatId: stats ? `stats-${id}` : undefined,
        }) as RegulationSet;
    const OLD = reg("old", "2026-01-01", true);
    const PREV = reg("prev", "2026-06-01", true);
    const NEW = reg("new", "2026-12-01", false);
    const NEXT = reg("next", "2027-03-01", false);
    const ALL = [OLD, PREV, NEW, NEXT];

    it("legality and calculations default to the regulation in effect", () => {
        assert.equal(getCurrentRegulation("2026-11-30", ALL).id, "prev");
        assert.equal(getCurrentRegulation("2026-12-01", ALL).id, "new");
        // A regulation registered before it starts is not the default yet.
        assert.equal(getCurrentRegulation("2027-02-28", ALL).id, "new");
        assert.equal(getCurrentRegulation("2025-01-01", ALL).id, "old");
    });

    it("the registry's regulation in effect follows M-C's handover to M-D", () => {
        assert.equal(getCurrentRegulation("2026-11-30").id, "champions-regmc");
        assert.equal(getCurrentRegulation("2026-12-01").id, "champions-regmd");
    });

    it("a regulation without statistics borrows the newest earlier regulation's", () => {
        assert.equal(usageRegulationFor(PREV, ALL)?.id, "prev");
        assert.equal(usageRegulationFor(NEW, ALL)?.id, "prev");
        assert.equal(usageRegulationFor(NEXT, ALL)?.id, "prev");
        assert.equal(usageRegulationFor({ ...NEW, startDate: "2025-01-01" }, ALL), undefined);
    });

    it("an explicit format wins over either default", () => {
        assert.equal(resolveRegulation("champions-regma").id, "champions-regma");
        assert.equal(resolveUsageRegulation("champions-regma").id, "champions-regma");
        assert.equal(resolveRegulation(undefined).id, getCurrentRegulation().id);
        assert.equal(resolveUsageRegulation(undefined).id, getDefaultUsageRegulation().id);
    });

    it("uses M-D's MunchStats KV key directly once wired up, and borrows for unmapped regulations", () => {
        const source = usageSource(REGMD);
        assert.equal(source.note, "");
        assert.equal(source.label, REGMD.shortLabel);
        assert.equal(source.statsId, REGMD.showdownFormatId ?? `munchstats:${REGMD.id}`);
        assert.deepEqual(usageSource(REGMC), {
            statsId: REGMC.showdownFormatId,
            label: REGMC.shortLabel,
            note: "",
        });
    });
});

describe("Mega Tatsugiri", () => {
    const forms = ["Tatsugiri-Curly-Mega", "Tatsugiri-Droopy-Mega", "Tatsugiri-Stretchy-Mega"];

    it("resolves and looks up every form", () => {
        for (const name of forms) {
            assert.equal(resolvePokemon(name)?.mega?.megaName, name);
            assert.equal(lookupPokemon({ pokemon: name }).ok, true, name);
        }
    });

    it("raises Special Attack one stage with Special Order unless a stage is given", async () => {
        const calc = (boosts?: { spa: number }) =>
            calculateDamage(
                {
                    attacker: {
                        pokemon: "Tatsugiri-Curly-Mega",
                        nature: "Modest",
                        statPoints: { spa: 32 },
                        ...(boosts ? { boosts } : {}),
                    },
                    defender: { pokemon: "Garchomp", nature: "Jolly", statPoints: { hp: 2 } },
                    move: "Draco Meteor",
                    format: "champions-regmd",
                },
                {} as Env,
            );
        const boosted = await calc();
        const plain = await calc({ spa: 0 });
        if (!boosted.ok || !plain.ok) assert.fail("calculation failed");
        else {
            assert.match(boosted.text, /\+1 32\+ SpA Tatsugiri-Curly-Mega/);
            assert.match(boosted.text, /\+1 Special Attack from Special Order on entry/);
            assert.doesNotMatch(plain.text, /Special Order on entry/);
            assert.doesNotMatch(plain.text, /\+1 32\+ SpA/);
        }
    });

    it("accepts Special Order as the Mega's ability", async () => {
        const env = envWithLegality(REGMD, ["Tatsugiri"]);
        const outcome = await validateTeam(
            {
                team: [{ pokemon: "Tatsugiri-Curly-Mega", ability: "Special Order" }],
                format: "champions-regmd",
            },
            env,
        );
        assert.equal(outcome.ok, true);
        if (outcome.ok) assert.equal(outcome.data.valid, true, String(outcome.data.errors));
        const calc = await calculateDamage(
            {
                attacker: { pokemon: "Tatsugiri-Droopy-Mega", ability: "Special Order" },
                defender: { pokemon: "Dondozo" },
                move: "Muddy Water",
            },
            {} as Env,
        );
        assert.equal(calc.ok, true);
    });

    it("validates every form under M-D", async () => {
        const env = envWithLegality(REGMD, ["Tatsugiri", "Tatsugiri-Droopy", "Tatsugiri-Stretchy"]);
        for (const name of forms) {
            const outcome = await validateTeam(
                { team: [{ pokemon: name }], format: "champions-regmd" },
                env,
            );
            assert.equal(outcome.ok, true, name);
            if (outcome.ok)
                assert.equal(outcome.data.valid, true, `${name}: ${outcome.data.errors}`);
        }
    });
});

describe("validate_team under Regulation M-D", () => {
    const team = [
        { pokemon: "Heatran-Mega", moves: ["Magma Storm", "Earth Power"] },
        { pokemon: "Dondozo", moves: ["Wave Crash", "Order Up"], ability: "Unaware" },
        { pokemon: "Tatsugiri-Droopy", moves: ["Draco Meteor", "Muddy Water"] },
        { pokemon: "Umbreon", moves: ["Play Rough", "Foul Play"] },
    ];

    it("accepts M-D's new Pokémon and Megas, and the balance update's moves", async () => {
        const env = envWithLegality(REGMD, ["Heatran", "Dondozo", "Tatsugiri-Droopy", "Umbreon"]);
        const outcome = await validateTeam({ team, format: "champions-regmd" }, env);
        assert.equal(outcome.ok, true);
        if (outcome.ok) {
            assert.equal(outcome.data.valid, true, JSON.stringify(outcome.data.errors));
        }
    });

    it("still rejects them under M-C", async () => {
        const env = envWithLegality(REGMC, ["Umbreon"]);
        const outcome = await validateTeam({ team, format: "champions-regmc" }, env);
        assert.equal(outcome.ok, true);
        if (outcome.ok) {
            const errors = (outcome.data.errors as string[]).join("\n");
            assert.match(errors, /Heatran-Mega is not available in Champions Reg M-C/);
            assert.match(errors, /Dondozo is not legal in Champions Reg M-C/);
            assert.doesNotMatch(errors, /Play Rough/);
        }
    });
});

describe("moves added by Pokémon Champions balance updates", () => {
    it("lists only moves the Showdown data lacks", () => {
        for (const [pokemon, moves] of Object.entries(CHAMPIONS_LEARNSET_ADDITIONS)) {
            const learnset = getFullLearnset(pokemon);
            assert.ok(learnset, `${pokemon} has no learnset`);
            for (const move of moves) {
                assert.deepEqual(
                    learnset?.[move],
                    ["champions"],
                    `${pokemon} already learns ${move} in the Showdown data; remove the addition`,
                );
            }
        }
    });

    it("validate_moveset accepts them and says where they come from", () => {
        const outcome = validateMoveset({ pokemon: "Emboar", moves: ["Slack Off", "Flare Blitz"] });
        assert.equal(outcome.ok, true);
        if (outcome.ok) {
            const [slackOff] = outcome.data.moves as { learnable: boolean; detail: string }[];
            assert.equal(slackOff.learnable, true);
            assert.match(slackOff.detail, /Pokémon Champions balance update/);
        }
    });

    it("reaches Pokémon that inherit the addition, and no others", () => {
        assert.ok(getFullLearnset("Umbreon")?.playrough);
        assert.equal(getFullLearnset("Eevee")?.playrough, undefined);
        assert.equal(getFullLearnset("Sylveon")?.playrough?.includes("champions"), false);
    });
});

describe("calculator data for Regulation M-D", () => {
    it("adds only what the calculator's Champions data lacks and its Gen 9 data has", async () => {
        const { calc } = await loadCalc();
        const champions = calc.Generations.get(0);
        const gen9 = calc.Generations.get(9);
        for (const name of CALC_SPECIES_ADDITIONS) {
            assert.equal(
                champions.species.get(toID(name)),
                undefined,
                `${name}: remove the addition`,
            );
            assert.ok(
                gen9.species.get(toID(name)),
                `${name} is not in the calculator's Gen 9 data`,
            );
        }
        for (const name of CALC_ITEM_ADDITIONS) {
            assert.equal(
                champions.items.get(toID(name)),
                undefined,
                `${name}: remove the addition`,
            );
            assert.ok(gen9.items.get(toID(name)), `${name} is not in the calculator's Gen 9 data`);
        }
    });

    it("can calculate with every Mega Evolution the regulation allows", async () => {
        const { calc } = await loadCalc();
        const gen = championsGeneration(calc);
        const missing = REGMD.megaForms
            .map((mega) => mega.megaName)
            .filter((name) => !gen.species.get(toID(name)));
        assert.deepEqual(missing, [], "add these to CALC_SPECIES_ADDITIONS");
    });

    it("keeps names outside the additions unknown", async () => {
        const { calc } = await loadCalc();
        const gen = championsGeneration(calc);
        assert.ok(gen.species.get("heatran"));
        assert.ok(gen.moves.get("magmastorm"));
        assert.ok(gen.abilities.get("commander"));
        assert.equal(gen.species.get("mewtwo"), undefined);
        assert.equal(gen.items.get("boosterenergy"), undefined);
        assert.equal(gen.moves.get("psystrike"), undefined);
    });

    it("calculates M-D's new Pokémon and applies Choice Specs", async () => {
        const outcome = await calculateDamage(
            {
                attacker: {
                    pokemon: "Heatran",
                    nature: "Modest",
                    statPoints: { spa: 32 },
                    ability: "Flash Fire",
                    item: "Choice Specs",
                },
                defender: { pokemon: "Dondozo", ability: "Unaware", item: "Leftovers" },
                move: "Magma Storm",
                format: "champions-regmd",
            },
            {} as Env,
        );
        if (!outcome.ok) assert.fail((outcome as { message: string }).message);
        else {
            assert.match(outcome.text, /Choice Specs Heatran Magma Storm vs\. .*Dondozo/);
            assert.doesNotMatch(
                outcome.text,
                /Choice Specs's 1\.5× Special Attack is not included/,
            );
            assert.ok(
                (outcome.data.appliedEffects as string[]).some((e) =>
                    /Choice Specs \(1\.5× Special Attack\)/.test(e),
                ),
            );
        }
    });

    it("does not make Mega Heatran immune to Fire", async () => {
        const outcome = await calculateDamage(
            {
                attacker: { pokemon: "Charizard", nature: "Modest", statPoints: { spa: 32 } },
                defender: { pokemon: "Heatran-Mega" },
                move: "Flamethrower",
                format: "champions-regmd",
            },
            {} as Env,
        );
        if (!outcome.ok) assert.fail((outcome as { message: string }).message);
        else {
            assert.doesNotMatch(outcome.text, /: 0-0 \(0 - 0%\)/);
            assert.match(outcome.text, /Water Compaction/);
        }
    });

    it("says when an ability's effect is left out", async () => {
        const outcome = await calculateDamage(
            {
                attacker: { pokemon: "Regieleki", ability: "Transistor", nature: "Timid" },
                defender: { pokemon: "Dondozo" },
                move: "Thunderbolt",
                format: "champions-regmd",
            },
            {} as Env,
        );
        if (!outcome.ok) assert.fail((outcome as { message: string }).message);
        else assert.match(outcome.text, /Transistor's effect .* is not included/);
    });

    it("still rejects a Pokémon no regulation allows", async () => {
        const outcome = await calculateDamage(
            { attacker: { pokemon: "Mewtwo" }, defender: { pokemon: "Heatran" }, move: "Psychic" },
            {} as Env,
        );
        assert.equal(outcome.ok, false);
    });
});
