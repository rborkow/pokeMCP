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
 * Mega abilities: the snapshot predates the abilities Champions gave its new
 * Megas and lists the base Pokémon's instead. The values below are the only
 * ability each Mega has in Smogon's M-C ladder data (2026-11, 100% of sets), and
 * `@smogon/calc`'s Champions data agrees.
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
    chandeluremega: { abilities: { 0: "Infiltrator" } },
    chesnaughtmega: { abilities: { 0: "Bulletproof" } },
    clefablemega: { abilities: { 0: "Magic Bounce" } },
    delphoxmega: { abilities: { 0: "Levitate" } },
    dragalgemega: { abilities: { 0: "Regenerator" } },
    dragonitemega: { abilities: { 0: "Multiscale" } },
    eelektrossmega: { abilities: { 0: "Eelevate" } },
    emboarmega: { abilities: { 0: "Mold Breaker" } },
    excadrillmega: { abilities: { 0: "Piercing Drill" } },
    falinksmega: { abilities: { 0: "Defiant" } },
    feraligatrmega: { abilities: { 0: "Dragonize" } },
    floettemega: { abilities: { 0: "Fairy Aura" } },
    froslassmega: { abilities: { 0: "Snow Warning" } },
    greninjamega: { abilities: { 0: "Protean" } },
    meganiummega: { abilities: { 0: "Mega Sol" } },
    pyroarmega: { abilities: { 0: "Fire Mane" } },
    scolipedemega: { abilities: { 0: "Shell Armor" } },
    scraftymega: { abilities: { 0: "Intimidate" } },
    victreebelmega: { abilities: { 0: "Innards Out" } },
};

/** Abilities new to Champions, which the bundled ability data has no entry for. */
export const CHAMPIONS_NEW_ABILITIES: Readonly<Record<string, { name: string }>> = {
    auraguard: { name: "Aura Guard" },
    dragonize: { name: "Dragonize" },
    eelevate: { name: "Eelevate" },
    firemane: { name: "Fire Mane" },
    megasol: { name: "Mega Sol" },
    piercingdrill: { name: "Piercing Drill" },
    specialorder: { name: "Special Order" },
    spicyspray: { name: "Spicy Spray" },
};
