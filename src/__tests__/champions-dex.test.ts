/** Champions corrections to the bundled Pokédex (`src/champions-dex.ts`). */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { CHAMPIONS_SPECIES_CORRECTIONS } from "../champions-dex.js";
import { championsGeneration } from "../connector/champions-calc.js";
import { loadCalc } from "../connector/matchup.js";
import { lookupPokemon } from "../connector/pokemon.js";
import { Pokedex } from "../data/pokedex.js";
import { getPokemon } from "../data-loader.js";
import { getRegulation } from "../regulations/registry.js";

describe("Champions corrections to the bundled Pokédex", () => {
    it("each changes the bundled data and matches the calculator's Champions data", async () => {
        const { calc } = await loadCalc();
        const gen = championsGeneration(calc);
        for (const [id, correction] of Object.entries(CHAMPIONS_SPECIES_CORRECTIONS)) {
            const bundled = (Pokedex as Record<string, Record<string, unknown>>)[id];
            assert.ok(bundled, `${id} is not in the bundled Pokédex`);
            for (const [field, value] of Object.entries(correction)) {
                assert.notDeepEqual(bundled[field], value, `${id}.${field}: remove the correction`);
                assert.deepEqual(getPokemon(id)?.[field as "baseStats"], value);
            }
            const species = gen.species.get(id);
            if (correction.baseStats)
                assert.deepEqual({ ...species.baseStats }, correction.baseStats);
            if (correction.abilities)
                assert.deepEqual({ ...species.abilities }, correction.abilities);
        }
    });

    it("reaches lookup_pokemon and the regulation's Mega list", () => {
        const outcome = lookupPokemon({ pokemon: "Starmie-Mega" });
        assert.equal(outcome.ok, true);
        if (outcome.ok) {
            const data = outcome.data as {
                baseStats: { atk: number };
                abilities: { name: string; hidden: boolean }[];
            };
            assert.equal(data.baseStats.atk, 100);
            assert.deepEqual(data.abilities, [{ name: "Huge Power", hidden: false }]);
        }
        const mega = getRegulation("champions-regmd")?.megaForms.find(
            (m) => m.megaName === "Starmie-Mega",
        );
        assert.equal(mega?.postMegaBaseStats?.atk, 100);
        assert.equal(mega?.postMegaAbility, "Huge Power");
    });
});
