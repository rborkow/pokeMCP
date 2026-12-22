/**
 * Makes MunchStats' in-game records look like the Smogon records every usage
 * and matchup tool was written for. Three differences matter:
 *
 * - Abilities, items and moves are keyed by display name ("Sitrus Berry"), where
 *   Smogon uses ids ("sitrusberry"). Looked up as ids they match nothing, and a
 *   set silently falls back to the first listed ability and no item.
 * - The game ranks a Pokémon together with its Mega Evolutions, where Smogon
 *   lists each Mega as its own entry. The share holding the Mega Stone says how
 *   often it is played as the Mega.
 * - Some Mega Stones are misread for another species' (59% of Latias "hold"
 *   Altarianite, which does nothing for it).
 *
 * This runs when a record is read, so it also covers records already stored.
 */
import { getPokemon, toID } from "./data-loader.js";
import type { MegaForm } from "./regulations/mega-data.js";
import type { PokemonStats } from "./stats.js";

type Tally = Record<string, number>;

/** How a Mega Evolution's record was read out of the record it shares with its base Pokémon. */
export interface MegaShare {
    /** The Pokémon the game ranks, e.g. "Charizard". */
    base: string;
    /** Percentage of its sets that hold this Mega's stone. */
    stonePercent: number;
    /** False when another of its Mega Stones is more common, so the sets mostly describe that one. */
    mainMega: boolean;
}

// Megas the game ranks under a name other than their `basePokemon`.
const RANKED_AS: Record<string, string> = {
    floettemega: "Floette-Eternal",
    tatsugiridroopymega: "Tatsugiri-Droopy",
    tatsugiristretchymega: "Tatsugiri-Stretchy",
};

/** The name a Mega Evolution is ranked under in the game, e.g. "Charizard" for Charizard-Mega-Y. */
export function rankedAs(form: MegaForm): string {
    return RANKED_AS[toID(form.megaName)] ?? form.basePokemon;
}

function baseSpeciesId(name: string): string {
    const species = getPokemon(name);
    // The bundled dex has no entry for some cosmetic forms ("Tatsugiri-Droopy").
    return toID(species?.baseSpecies ?? species?.name ?? name.split("-")[0]);
}

/** The Mega Evolution `holder` becomes with `item`, or undefined if the item is not its stone. */
export function megaFormHeldBy(
    holder: string,
    item: string,
    forms: readonly MegaForm[],
): MegaForm | undefined {
    const base = baseSpeciesId(holder);
    const matches = forms.filter(
        (f) => toID(f.megaStone) === toID(item) && toID(f.basePokemon) === base,
    );
    // Tatsugiri's three forms share one stone; each has its own Mega.
    return matches.find((f) => toID(f.megaName) === `${toID(holder)}mega`) ?? matches[0];
}

function byId(tally: Tally | undefined): Tally | undefined {
    if (!tally) return undefined;
    const out: Tally = {};
    for (const [name, weight] of Object.entries(tally)) {
        const id = toID(name);
        if (id) out[id] = (out[id] ?? 0) + weight;
    }
    return out;
}

/**
 * Read another species' Mega Stone as this Pokémon's own. Only when it has
 * exactly one Mega Evolution and its own stone is missing from the record, so
 * a real entry is never overwritten.
 */
function correctMisreadStone(holder: string, items: Tally, forms: readonly MegaForm[]): Tally {
    const own = new Set(
        forms
            .filter((f) => toID(f.basePokemon) === baseSpeciesId(holder))
            .map((f) => toID(f.megaStone)),
    );
    if (own.size !== 1) return items;
    const [stone] = own;
    if (items[stone]) return items;
    const stones = new Set(forms.map((f) => toID(f.megaStone)));
    const out: Tally = {};
    for (const [id, weight] of Object.entries(items)) {
        const key = stones.has(id) ? stone : id;
        out[key] = (out[key] ?? 0) + weight;
    }
    return out;
}

/** An in-game record with ids for keys, like Smogon's. */
export function normalizeInGameRecord(
    stats: PokemonStats,
    forms: readonly MegaForm[],
): PokemonStats {
    const items = byId(stats.Items);
    return {
        ...stats,
        ...(stats.Abilities ? { Abilities: byId(stats.Abilities) } : {}),
        ...(items ? { Items: correctMisreadStone(stats.displayName, items, forms) } : {}),
        ...(stats.Moves ? { Moves: byId(stats.Moves) } : {}),
    };
}

/**
 * A Mega Evolution's own record, taken from the normalized record it shares
 * with its base Pokémon. Null when sets are recorded and none holds its stone.
 */
export function megaRecord(
    base: PokemonStats,
    form: MegaForm,
    forms: readonly MegaForm[],
): PokemonStats | null {
    const { Abilities: _, Items: items, ...rest } = base;
    // Ranked too low for its sets to be collected: the rank is all there is.
    if (!items) return { ...rest, displayName: form.megaName };
    const stone = toID(form.megaStone);
    const stonePercent = items[stone] ?? 0;
    if (stonePercent <= 0) return null;
    // Charizard has two Megas, for example: Charizardite Y 96%, Charizardite X 3%.
    const mainMega = !forms.some(
        (f) => f.basePokemon === form.basePokemon && (items[toID(f.megaStone)] ?? 0) > stonePercent,
    );
    const share: MegaShare = { base: base.displayName, stonePercent, mainMega };
    return {
        ...rest,
        displayName: form.megaName,
        ...(form.postMegaAbility ? { Abilities: { [toID(form.postMegaAbility)]: 100 } } : {}),
        Items: { [stone]: 100 },
        megaShare: share,
    };
}
