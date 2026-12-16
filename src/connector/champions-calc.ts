/**
 * The calculator's Pokémon Champions data, extended with what later
 * regulations added before `@smogon/calc` ships it.
 *
 * `@smogon/calc` 0.12.0 (the newest release, 2026-09-18) models the game
 * through Regulation M-C. Regulation M-D (2026-12-02) added Pokémon, items and
 * Mega Evolutions its Champions data lacks, so every calculation naming one
 * failed as an unknown name. This wraps the Champions generation so those
 * entries fall back to the calculator's Gen 9 data, which has them with the
 * same base stats, types and move data the game uses unless a balance update
 * changed them. Everything else still comes from the Champions data, and a
 * name outside these lists stays unknown.
 *
 * Remove an entry once the calculator's Champions data has it; a test fails
 * when one becomes redundant.
 */
import { getFullLearnset, toID } from "../data-loader.js";

type Calc = any;

/** Pokémon and Mega Evolutions Regulation M-D added. */
export const CALC_SPECIES_ADDITIONS: readonly string[] = [
    "Grumpig",
    "Flygon",
    "Zangoose",
    "Seviper",
    "Kecleon",
    "Regirock",
    "Regice",
    "Registeel",
    "Latias",
    "Latias-Mega",
    "Latios",
    "Latios-Mega",
    "Porygon-Z",
    "Heatran",
    "Heatran-Mega",
    "Regigigas",
    "Cryogonal",
    "Cobalion",
    "Terrakion",
    "Virizion",
    "Greninja-Bond",
    "Regieleki",
    "Regidrago",
    "Grafaiai",
    "Flamigo",
    "Dondozo",
    "Tatsugiri",
    "Tatsugiri-Droopy",
    "Tatsugiri-Stretchy",
    "Tatsugiri-Curly-Mega",
    "Tatsugiri-Droopy-Mega",
    "Tatsugiri-Stretchy-Mega",
];

/** Held items Regulation M-D added, including its new Mega Stones. */
export const CALC_ITEM_ADDITIONS: readonly string[] = [
    "Adrenaline Orb",
    "Assault Vest",
    "Choice Band",
    "Choice Specs",
    "Flame Orb",
    "Mirror Herb",
    "Toxic Orb",
    "Weakness Policy",
    "Heatranite",
    "Latiasite",
    "Latiosite",
    "Tatsugirinite",
];

/**
 * Where the calculator's Gen 9 data is wrong for Champions. Mega Heatran:
 * the calculator gives it Flash Fire, which makes it immune to Fire; Pokémon
 * Showdown has Water Compaction, and the 2 December 2026 balance notes say a
 * Flash Fire boost now survives Mega Evolution, i.e. the Mega loses Flash Fire.
 * Mega Tatsugiri: the calculator gives it Commander; in Champions it has
 * Special Order, which the calculator does not know (see `EXTRA_ABILITIES`).
 */
const SPECIAL_ORDER = { abilities: { 0: "Special Order" } };
const SPECIES_OVERRIDES: Readonly<Record<string, { abilities: Record<string, string> }>> = {
    heatranmega: { abilities: { 0: "Water Compaction" } },
    tatsugiricurlymega: SPECIAL_ORDER,
    tatsugiridroopymega: SPECIAL_ORDER,
    tatsugiristretchymega: SPECIAL_ORDER,
};

/** Champions abilities the calculator has no record of at all. */
const EXTRA_ABILITIES: Readonly<Record<string, { kind: "Ability"; id: string; name: string }>> = {
    specialorder: { kind: "Ability", id: "specialorder", name: "Special Order" },
};

/**
 * Abilities that raise a stat when the Pokémon enters battle, which the
 * calculator's Champions mechanics do not apply. A calculation applies the
 * boost unless the caller gave that stat's stage, and says so.
 */
export const CALC_ENTRY_BOOSTS: Readonly<
    Record<string, { stat: "atk" | "def" | "spa" | "spd" | "spe"; stages: number; label: string }>
> = {
    specialorder: { stat: "spa", stages: 1, label: "Special Attack" },
};

/**
 * Abilities of M-D's new Pokémon that change damage but that the calculator's
 * Champions mechanics do not apply. A result for a Pokémon with one says so.
 */
export const CALC_UNAPPLIED_ABILITIES: Readonly<Record<string, string>> = {
    battlebond: "+1 Attack, Special Attack and Speed after a knockout",
    dragonsmaw: "1.5× Attack and Special Attack for Dragon moves",
    slowstart: "halved Attack for its first five turns",
    transistor: "1.3× Attack and Special Attack for Electric moves",
};

/**
 * Items new to Champions in Regulation M-D whose stat boost the calculator's
 * Champions mechanics do not apply (they were banned until M-D, so it never
 * modelled them). A result for a Pokémon holding one says the boost is left out.
 * Weakness Policy, the Orbs and Mirror Herb change nothing in a single hit.
 */
export const CALC_UNAPPLIED_ITEMS: Readonly<Record<string, string>> = {
    choiceband: "Attack",
    choicespecs: "Special Attack",
    assaultvest: "Special Defense",
};

let cached: { calc: Calc; generation: Calc } | null = null;

/** A species table with `SPECIES_OVERRIDES` applied, leaving the calculator's records untouched. */
function withOverrides(table: Calc): Calc {
    return {
        get(id: string) {
            const data = table.get(id);
            const override = SPECIES_OVERRIDES[id];
            if (!data || !override) return data;
            return Object.assign(Object.create(Object.getPrototypeOf(data)), data, override);
        },
    };
}

/**
 * The Champions generation (`Generations.get(0)`) with the additions above.
 * Abilities and moves fall back for the added Pokémon only: their own
 * abilities, and the moves they learn in Pokémon Scarlet and Violet (the
 * closest published list to their Champions movepools).
 */
export function championsGeneration(calc: Calc): Calc {
    if (cached?.calc === calc) return cached.generation;
    const champions = calc.Generations.get(0);
    const gen9 = calc.Generations.get(9);

    const species = new Set(CALC_SPECIES_ADDITIONS.map(toID));
    const items = new Set(CALC_ITEM_ADDITIONS.map(toID));
    const abilities = new Set<string>();
    const moves = new Set<string>();
    const speciesTable = withOverrides(gen9.species);
    for (const id of species) {
        const data = speciesTable.get(id);
        for (const ability of Object.values(data?.abilities ?? {})) {
            abilities.add(toID(String(ability)));
        }
        const learnset = getFullLearnset(data?.baseSpecies ?? data?.name ?? id) ?? {};
        for (const [move, sources] of Object.entries(learnset)) {
            if (sources.some((source) => source.startsWith("9"))) moves.add(move);
        }
    }

    const withFallback = (table: Calc, fallback: Calc, allowed: Set<string>) => ({
        get: (id: string) => table.get(id) ?? (allowed.has(id) ? fallback.get(id) : undefined),
        *[Symbol.iterator]() {
            yield* table;
            for (const id of allowed) {
                if (!table.get(id) && fallback.get(id)) yield fallback.get(id);
            }
        },
    });

    const generation = {
        num: champions.num,
        natures: champions.natures,
        types: champions.types,
        species: withFallback(champions.species, speciesTable, species),
        items: withFallback(champions.items, gen9.items, items),
        abilities: withFallback(
            champions.abilities,
            { get: (id: string) => gen9.abilities.get(id) ?? EXTRA_ABILITIES[id] },
            new Set([...abilities, ...Object.keys(EXTRA_ABILITIES)]),
        ),
        moves: withFallback(champions.moves, gen9.moves, moves),
    };
    cached = { calc, generation };
    return generation;
}
