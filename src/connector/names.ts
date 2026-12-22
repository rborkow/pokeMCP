/**
 * Name spellings: turning what an assistant wrote into the name the data uses.
 *
 * Pokémon Showdown writes a form after its Pokémon ("Ninetales-Alola"). The games write
 * most forms the other way round ("Alolan Ninetales"), and players abbreviate them
 * ("Landorus-T"). A spelling is only accepted when it can mean exactly one Pokémon;
 * anything else stays unknown, and the caller gets suggestions instead of a guess.
 */
import { getAbility, getItem, getMove, getPokedex, getPokemon, toID } from "../data-loader.js";
import type { MegaForm } from "../regulations/mega-data.js";
import { REGULATIONS } from "../regulations/registry.js";
import type { PokemonSpecies } from "../types.js";
import { correction } from "./suggestions.js";
import type { FailReason, Failure } from "./types.js";

/** Words the games add to a form's name that Showdown leaves out ("Aegislash (Blade Forme)"). */
const FILLER = new Set(["form", "forme", "breed", "family", "of", "style", "size"]);

const WORDS: Readonly<Record<string, string>> = {
    alolan: "alola",
    galarian: "galar",
    hisuian: "hisui",
    paldean: "paldea",
    female: "f",
    male: "m",
};

/** Forms nobody means by a short name, or that exist only as raids or display variants. */
const EXCLUDED_FORM = /Gmax|Totem|Mega|Primal|Tera$/;

/**
 * Cosmetic forms are the same Pokémon in battle, so they take the base Pokémon's name.
 * Tatsugiri's three are listed separately in usage data and Mega Evolve separately.
 */
const SEPARATE_COSMETIC_FORMS = new Set(["Tatsugiri"]);

/** Plain letters: "Flabébé" → "Flabebe", "Meowstic♀" → "Meowstic-F". */
function plain(input: string): string {
    return input
        .replace(/♀/g, "-F")
        .replace(/♂/g, "-M")
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .trim();
}

/** A name's words in a fixed order, so "Wash Rotom" and "Rotom-Wash" compare equal. */
function wordKey(name: string): string {
    return name
        .toLowerCase()
        .replace(/['’.:]/g, "")
        .split(/[^a-z0-9]+/)
        .filter((word) => word && !FILLER.has(word))
        .map((word) => WORDS[word] ?? word)
        .sort()
        .join(" ");
}

const isReal = (species: PokemonSpecies | undefined): species is PokemonSpecies =>
    Boolean(species && species.num > 0);

/**
 * The three Tatsugiri forms Mega Evolve into Pokémon that are the same in battle, so
 * "Tatsugiri-Mega" takes the Curly form, which plain Tatsugiri is. Only the Eternal Flower
 * Floette Mega Evolves, and its Mega is named without the form.
 */
const MEGA_ALIASES: Readonly<Record<string, string>> = {
    tatsugirimega: "Tatsugiri-Curly-Mega",
    megatatsugiri: "Tatsugiri-Curly-Mega",
    floetteeternalmega: "Floette-Mega",
    megafloetteeternal: "Floette-Mega",
};

let spellings: Map<string, string | null> | undefined;

/** Every accepted word set and the one name it means; null when it could mean several. */
function spellingIndex(): Map<string, string | null> {
    if (spellings) return spellings;
    const index = new Map<string, string | null>();
    const add = (spelling: string, name: string) => {
        const key = wordKey(spelling);
        const existing = index.get(key);
        index.set(key, existing === undefined || existing === name ? name : null);
    };
    const megas = new Map<string, MegaForm>(
        REGULATIONS.flatMap((r) => r.megaForms).map((form) => [form.megaName, form]),
    );
    for (const mega of megas.values()) {
        const letter = /-([XYZ])$/.exec(mega.megaName)?.[1];
        const suffix = letter ? `Mega ${letter}` : "Mega";
        add(mega.megaName, mega.megaName);
        // "Meowstic-Mega" for Meowstic-F-Mega, the only one the game has.
        const family = getPokemon(mega.basePokemon)?.baseSpecies;
        if (family) add(`${family} ${suffix}`, mega.megaName);
        // "Charizard-Y": only two-Mega Pokémon have the letter, so it names one Mega.
        if (letter) add(`${mega.basePokemon} ${letter}`, mega.megaName);
    }
    for (const species of Object.values(getPokedex())) {
        const base = species.baseSpecies ? getPokemon(species.baseSpecies) : species;
        if (!isReal(base) || !(species.num > 0 || species.isCosmeticForme)) continue;
        if (species.forme && EXCLUDED_FORM.test(species.forme)) continue;
        add(species.name, species.name);
        // The base form's own name: "Lycanroc-Midday", "Basculegion-Male".
        if (species.baseForme) add(`${species.name} ${species.baseForme}`, species.name);
    }
    spellings = index;
    return index;
}

/** Pokémon whose names have every word of the input: Tauros's three for "Paldean Tauros". */
export function formsWithWords(input: string): string[] {
    const words = wordKey(plain(input)).split(" ").filter(Boolean);
    if (words.length < 2) return [];
    return Object.values(getPokedex())
        .filter((s) => s.num > 0 && !EXCLUDED_FORM.test(s.forme ?? ""))
        .map((s) => s.name)
        .filter((name) => {
            const have = wordKey(name).split(" ");
            return words.every((word) => have.includes(word));
        });
}

/** "Landorus-T" → "Landorus-Therian", when only one of its forms starts with that letter. */
function abbreviatedForm(name: string): string | undefined {
    const match = /^(.+)[\s-]([a-z])$/i.exec(name);
    const base = match && getPokemon(match[1]);
    if (!isReal(base)) return undefined;
    const letter = match?.[2].toUpperCase() ?? "";
    const forms = Object.values(getPokedex()).filter(
        (s) =>
            s.num > 0 &&
            s.baseSpecies === base.name &&
            s.forme?.startsWith(letter) &&
            !EXCLUDED_FORM.test(s.forme),
    );
    return forms.length === 1 ? forms[0].name : undefined;
}

const isMegaName = (id: string) =>
    REGULATIONS.some((r) => r.megaForms.some((f) => f.formId === id || toID(f.megaName) === id));

/**
 * The name the Pokédex and usage data use for what the caller wrote. A name that is already
 * right, or that nothing matches, comes back as it was given (trimmed).
 */
export function canonicalPokemonName(input: string): string {
    const trimmed = input.trim();
    const name = plain(trimmed);
    const id = toID(name);
    const known = getPokemon(name);
    if (known?.isCosmeticForme && !SEPARATE_COSMETIC_FORMS.has(known.baseSpecies ?? "")) {
        return known.baseSpecies ?? name;
    }
    if (known || isMegaName(id)) return name;
    if (MEGA_ALIASES[id]) return MEGA_ALIASES[id];

    const matched = spellingIndex().get(wordKey(name));
    if (matched) return matched;
    const abbreviated = abbreviatedForm(name);
    if (abbreviated) return abbreviated;

    // A Mega the data doesn't describe, in the game's word order: callers explain the gap.
    const prefixed = /^mega[\s-]+(.+?)(?:[\s-]+([xyz]))?$/i.exec(name);
    if (prefixed && isReal(getPokemon(prefixed[1]))) {
        return `${prefixed[1]}-Mega${prefixed[2] ? `-${prefixed[2].toUpperCase()}` : ""}`;
    }
    return trimmed;
}

// --- Moves, items, abilities and natures ---

export type NamedThing = "move" | "item" | "ability" | "nature";

interface NamedEntry {
    name: string;
    type?: string;
    category?: string;
}
type NamedTable<T extends NamedEntry> = { get(id: string): T | undefined } & Iterable<T>;

const RENAMED: Readonly<Record<string, string>> = {
    // Moves the games renamed.
    vicegrip: "visegrip",
    faintattack: "feintattack",
    hijumpkick: "highjumpkick",
};

/**
 * Look a name up in one of the calculator's tables, allowing for old names and for
 * a note that repeats what the entry says: "Flare Blitz (Fire)", "Intimidate (Hidden)".
 */
function findNamed<T extends NamedEntry>(table: NamedTable<T>, input: string): T | undefined {
    const id = toID(input);
    const direct = table.get(RENAMED[id] ?? id);
    if (direct) return direct;
    const noted = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(input);
    if (!noted) return undefined;
    const entry = table.get(toID(noted[1]));
    const note = toID(noted[2]);
    const repeats = [toID(entry?.type ?? ""), toID(entry?.category ?? ""), "hidden"];
    return entry && note && repeats.includes(note) ? entry : undefined;
}

/**
 * Which kind of name wasn't recognised, for usage recording. It says what sort of name it
 * was, never the name.
 */
export function unknownNameReason(kind: NamedThing | "pokemon", input: string): FailReason {
    // No Latin letters at all: the name is in another language's script.
    if (toID(plain(input)) === "" && /\p{L}/u.test(input)) return "non_english_name";
    return `unknown_${kind}`;
}

const IN_SHOWDOWN: Readonly<Record<NamedThing, (id: string) => { name: string } | undefined>> = {
    move: getMove,
    item: getItem,
    ability: getAbility,
    nature: () => undefined,
};

const NOT_FOUND: Readonly<Record<NamedThing, (input: string, hint: string) => string>> = {
    move: (input, hint) =>
        `"${input}" is not a move in Pokémon Champions. Check the spelling.${hint}`,
    item: (input, hint) => `"${input}" is not a known item.${hint}`,
    ability: (input, hint) => `"${input}" is not a known ability.${hint}`,
    nature: (input, hint) =>
        `"${input}" is not a nature.${hint} Use one such as Adamant, Jolly, Modest, Timid, Bold or Calm.`,
};

/**
 * Resolve a move, item, ability or nature for a calculation. A real one the game doesn't have
 * says so, because "unknown" sends an assistant off to try other spellings of a name that was
 * right.
 */
export function resolveNamed<T extends NamedEntry>(
    kind: NamedThing,
    table: NamedTable<T>,
    input: string,
): { ok: true; value: T } | Failure {
    const entry = findNamed(table, input);
    if (entry) return { ok: true, value: entry };
    const id = toID(input);
    const elsewhere = IN_SHOWDOWN[kind](RENAMED[id] ?? id);
    if (elsewhere) {
        return {
            ok: false,
            error: `${elsewhere.name} is not in Pokémon Champions' battle data, so it cannot be used in a calculation.`,
            reason: "not_in_champions",
        };
    }
    return {
        ok: false,
        error: NOT_FOUND[kind](input, correction(input, table)),
        reason: unknownNameReason(kind, input),
    };
}
