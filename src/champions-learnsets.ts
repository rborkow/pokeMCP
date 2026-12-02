/**
 * Moves Pokémon Champions lets a Pokémon learn beyond the bundled Pokémon
 * Showdown learnsets (`src/data/learnsets.ts`, generated and never edited by
 * hand). `getFullLearnset` merges these in, so team and moveset checks accept
 * them in every regulation, as the game does.
 *
 * Only additions the Showdown data lacks are listed: a move the Pokémon or a
 * pre-evolution already learns there needs no entry. A test fails if an entry
 * becomes redundant after the data is regenerated.
 */

/** Learn source recorded for these moves. `validate_moveset` describes it in words. */
export const CHAMPIONS_LEARN_SOURCE = "champions";

/**
 * Battle balance adjustments of 2 December 2026 (version 1.3.0, the start of
 * Regulation M-D), from the official announcement at
 * https://news.pokemon-home.com/en/page/877.html. The same update also gave
 * Psych Up to 22 Pokémon, Roost to Beedrill and Hydreigon, Tailwind to Emolga
 * and Wonder Room to Umbreon, all of which Showdown's data already has.
 */
export const CHAMPIONS_LEARNSET_ADDITIONS: Readonly<Record<string, readonly string[]>> = {
    emboar: ["slackoff"],
    vaporeon: ["playrough"],
    jolteon: ["playrough"],
    flareon: ["playrough"],
    espeon: ["playrough"],
    umbreon: ["playrough"],
    leafeon: ["playrough"],
    glaceon: ["playrough"],
};
