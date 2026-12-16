/**
 * Where Pokémon Champions differs from the bundled Pokémon Showdown Pokédex
 * (`src/data/pokedex.ts`, generated and never edited by hand). `getPokemon`
 * applies these, so lookups, type analysis and the regulations' Mega lists all
 * see the game's numbers.
 *
 * Mega Starmie: the Showdown snapshot carries placeholder numbers ("FIXME:
 * change stats on generation shift": 140 Attack, base Starmie's abilities).
 * In Champions it has 100 Attack (confirmed by the maintainer, 2026-12-16) and
 * Huge Power, as `@smogon/calc`'s Champions data has it.
 *
 * A test fails when an entry matches the bundled data, so a regenerated
 * Pokédex that fixes it shows up.
 */
import type { PokemonSpecies } from "./types.js";

export const CHAMPIONS_SPECIES_CORRECTIONS: Readonly<
    Record<string, Partial<Pick<PokemonSpecies, "baseStats" | "abilities">>>
> = {
    starmiemega: {
        baseStats: { hp: 60, atk: 100, def: 105, spa: 130, spd: 105, spe: 120 },
        abilities: { 0: "Huge Power" },
    },
};
