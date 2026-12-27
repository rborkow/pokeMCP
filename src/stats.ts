/**
 * Current-month usage statistics from the POKEMON_STATS KV namespace: the
 * loaders and parsing the connector's usage tools build on
 * (src/connector/usage.ts).
 */
import type { UsageStatistics } from "smogon";
import { BoundedTtlCache } from "./bounded-cache.js";
import { toID } from "./data-loader.js";
import { type MegaShare, megaRecord, normalizeInGameRecord, rankedAs } from "./ingame-records.js";
import type { MegaForm } from "./regulations/mega-data.js";
import { getRegulation } from "./regulations/registry.js";

// --- Caches ---

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
// For the few small values nearly every call needs.
const SHARED_CACHE_TTL_MS = 30 * 60 * 1000;

// How long a Cloudflare location keeps a stats key before reading it from KV's central
// store again, which takes 100-300 ms. A location sees around eight requests an hour, so at
// an hour about one request in eight paid for that. The data changes weekly at most; an
// upload takes up to this long to show everywhere.
const KV_CACHE_TTL_S = 24 * 60 * 60;
// KV remembers a missing key as long as a found one, and a later read can't shorten that.
// A regulation's index appears once, with its first upload, and nothing works without it, so
// it is kept for less long. A missing `_sets` or single record has a fallback or is rare.
const KV_INDEX_TTL_S = 60 * 60;

/** Read a statistics key, through the location's cache. */
async function readKey(key: string, env: Env, cacheTtl = KV_CACHE_TTL_S): Promise<unknown> {
    return env.POKEMON_STATS.get(key, { type: "json", cacheTtl });
}

// Format indexes are small (info + a usage map) and there is one per regulation.
const indexCache = new BoundedTtlCache<FormatIndex>(8, SHARED_CACHE_TTL_MS);
const indexInFlight = new Map<string, Promise<FormatIndex | null>>();

// One Pokémon's record runs from tens of kilobytes to about a megabyte in
// memory for the most used ones, and every session on a machine shares this
// cache. Keep only enough to serve the follow-up questions about the Pokémon
// just looked at (usage, then teammates, then checks and counters).
const pokemonCache = new BoundedTtlCache<PokemonStats>(16, CACHE_TTL_MS);

// Reads in progress, keyed like the cache.
const inFlight = new Map<string, Promise<PokemonStats | null>>();

// --- Types ---

export interface FormatIndex {
    info: UsageStatistics["info"] & {
        source?: string;
        usageKind?: "usage" | "rank";
        fetchedAt?: string;
        championsUpdated?: string;
        attribution?: string;
    };
    pokemon: Record<string, number>; // displayName → usage (or rank-derived score)
    /** Present for rank-only sources (e.g. MunchStats in-game Champions): displayName → 1-based rank. */
    ranks?: Record<string, number>;
    version: number;
}

export const MUNCHSTATS_KV_PREFIX = "munchstats";

/**
 * Return `[name, usage]` entries ordered by popularity: ascending 1-based rank
 * for rank-only sources (MunchStats Champions in-game), or descending usage
 * share for Smogon chaos indexes.
 */
export function rankedPokemonEntries(index: FormatIndex): [string, number][] {
    if (index.info?.usageKind === "rank" && index.ranks) {
        return Object.entries(index.ranks)
            .sort(([, a], [, b]) => a - b)
            .map(([name]) => [name, index.pokemon[name] ?? 0]);
    }
    return Object.entries(index.pokemon).sort(([, a], [, b]) => b - a);
}

export interface PokemonStats {
    displayName: string;
    usage: number;
    Abilities?: Record<string, number>;
    Items?: Record<string, number>;
    Moves?: Record<string, number>;
    Spreads?: Record<string, number>;
    Teammates?: Record<string, number>;
    "Checks and Counters"?: Record<string, any>;
    "Tera Types"?: Record<string, number>;
    /** Set on a Mega Evolution read out of its base Pokémon's in-game record. */
    megaShare?: MegaShare;
    [key: string]: any;
}

// --- Data Access ---

/**
 * Get the format index (info + pokemon usage map).
 * Used by the tools that rank every Pokémon in a format.
 */
export async function getFormatIndex(format: string, env: Env): Promise<FormatIndex | null> {
    const cached = indexCache.get(format);
    if (cached) return cached;
    const pending = indexInFlight.get(format);
    if (pending) return pending;

    const read = (async () => {
        try {
            const index = (await readKey(
                `${format}:_index`,
                env,
                KV_INDEX_TTL_S,
            )) as FormatIndex | null;
            if (index?.version === 2) {
                indexCache.set(format, index);
                return index;
            }
        } catch (e) {
            console.error(`Error fetching index for ${format}:`, e);
        }
        return null;
    })();
    indexInFlight.set(format, read);
    try {
        return await read;
    } finally {
        indexInFlight.delete(format);
    }
}

/** The Mega Evolutions of the regulation an in-game stats key belongs to; null for Smogon's keys. */
function inGameMegaForms(format: string): readonly MegaForm[] | null {
    const prefix = `${MUNCHSTATS_KV_PREFIX}:`;
    if (!format.startsWith(prefix)) return null;
    return getRegulation(format.slice(prefix.length))?.megaForms ?? [];
}

/** The Mega Evolution a name means in an in-game stats key, whose record is its base Pokémon's. */
function inGameMega(pokemonName: string, format: string): MegaForm | undefined {
    const id = toID(pokemonName);
    return inGameMegaForms(format)?.find((f) => toID(f.megaName) === id);
}

/**
 * Get stats for a single Pokemon in a format.
 * Used by the per-Pokémon tools.
 *
 * In-game (MunchStats) records are returned in the same shape as Smogon's, and
 * a Mega Evolution is read out of its base Pokémon's record; see
 * ingame-records.ts.
 */
export async function getPokemonStats(
    pokemonName: string,
    format: string,
    env: Env,
): Promise<PokemonStats | null> {
    try {
        return await readPokemonStats(pokemonName, format, env);
    } catch (e) {
        console.error(`Error fetching ${toID(pokemonName)} stats for ${format}:`, e);
        return null;
    }
}

/** `getPokemonStats`, but a failed read throws, so null always means there is no record. */
export async function readPokemonStats(
    pokemonName: string,
    format: string,
    env: Env,
): Promise<PokemonStats | null> {
    const mega = inGameMega(pokemonName, format);
    if (mega) {
        const base = await readPokemonStats(rankedAs(mega), format, env);
        return base && megaRecord(base, mega);
    }
    const pokemonId = toID(pokemonName);
    const megaForms = inGameMegaForms(format);
    const cacheKey = `${format}:${pokemonId}`;

    const cached = pokemonCache.get(cacheKey);
    if (cached) return cached;

    // Share a read that is already under way. Several tool calls can ask for
    // the same Pokémon at once, and each record is large: without this, every
    // caller would hold its own parsed copy.
    const pending = inFlight.get(cacheKey);
    if (pending) return pending;

    const read = (async () => {
        const stored = (await readKey(`${format}:${pokemonId}`, env)) as PokemonStats | null;
        if (!stored?.displayName) return null;
        const stats = megaForms ? normalizeInGameRecord(stored, megaForms) : stored;
        pokemonCache.set(cacheKey, stats);
        return stats;
    })();
    inFlight.set(cacheKey, read);
    try {
        return await read;
    } finally {
        inFlight.delete(cacheKey);
    }
}

/** `{format}:_sets`: the parts of every Pokémon's record that its default set comes from. */
interface SetPack {
    version: number;
    pokemon: Record<string, PokemonStats>;
}

// Null remembers that a format has none yet, so its records are read one by one.
const setPacks = new BoundedTtlCache<SetPack | null>(4, SHARED_CACHE_TTL_MS);
const setPacksInFlight = new Map<string, Promise<SetPack | null>>();

async function getSetPack(format: string, env: Env): Promise<SetPack | null> {
    const cached = setPacks.get(format);
    if (cached !== undefined) return cached;
    const pending = setPacksInFlight.get(format);
    if (pending) return pending;
    const read = (async () => {
        try {
            const stored = (await readKey(`${format}:_sets`, env)) as SetPack | null;
            const pack = stored?.version === 1 && stored.pokemon ? stored : null;
            setPacks.set(format, pack);
            return pack;
        } catch (e) {
            // Not remembered: the next call tries again, and this one reads single records.
            console.error(`Error fetching sets for ${format}:`, e);
            return null;
        }
    })();
    setPacksInFlight.set(format, read);
    try {
        return await read;
    } finally {
        setPacksInFlight.delete(format);
    }
}

/**
 * A Pokémon's most used spreads, abilities, items and moves, for its default set.
 *
 * They come from one key that holds every Pokémon's, so a tool that needs twelve
 * sets, or forty, makes one read. The lists are cut to the top entries: use
 * `getPokemonStats` for shares, teammates or anything else. A failed read of a
 * single record throws, as in `readPokemonStats`.
 */
export async function readSetStats(
    pokemonName: string,
    format: string,
    env: Env,
): Promise<PokemonStats | null> {
    const pack = await getSetPack(format, env);
    if (!pack) return readPokemonStats(pokemonName, format, env);
    const mega = inGameMega(pokemonName, format);
    const id = toID(mega ? rankedAs(mega) : pokemonName);
    const stored = Object.prototype.propertyIsEnumerable.call(pack.pokemon, id)
        ? pack.pokemon[id]
        : null;
    if (!stored) {
        // Usually it has no statistics, which the index settles without a read per Pokémon. The
        // pack can be older than the index, though, and then its own record has them.
        const index = await getFormatIndex(format, env);
        const listed = !index || Object.keys(index.pokemon).some((name) => toID(name) === id);
        return listed ? readPokemonStats(pokemonName, format, env) : null;
    }
    const megaForms = inGameMegaForms(format);
    const stats = megaForms ? normalizeInGameRecord(stored, megaForms) : stored;
    return mega ? megaRecord(stats, mega) : stats;
}

/**
 * Read the weekly MunchStats Champions in-game index for a regulation.
 * Stored under `munchstats:{regulationId}:_index` in POKEMON_STATS KV.
 */
export async function getMunchstatsFormatIndex(
    regulationId: string,
    env: Env,
): Promise<FormatIndex | null> {
    return getFormatIndex(`${MUNCHSTATS_KV_PREFIX}:${regulationId}`, env);
}

/**
 * Read one Pokémon's weekly MunchStats Champions in-game stats (moves, items,
 * abilities, natures, stat-point spreads, teammates).
 */
export async function getMunchstatsPokemonStats(
    pokemonName: string,
    regulationId: string,
    env: Env,
): Promise<PokemonStats | null> {
    return getPokemonStats(pokemonName, `${MUNCHSTATS_KV_PREFIX}:${regulationId}`, env);
}

/**
 * A single parsed "Checks and Counters" entry.
 */
export interface CheckCounterEntry {
    name: string;
    /** Smogon's checks/counters rating: (p − 4·d) × 100 */
    score: number;
    /** Raw win rate p as a percentage (KOs or forces a switch) */
    winRate: number;
    /** Number of encounters (rounded) */
    sampleSize: number;
}

/**
 * Parse the raw Smogon chaos "Checks and Counters" data into scored entries.
 *
 * Each raw entry is `{ n, p, d }` where n = number of encounters, p = fraction
 * of encounters where the counter "wins" (KOs the target or forces it out),
 * and d = the standard deviation of p. Smogon's standard rating is p − 4·d,
 * displayed ×100. Entries are sorted by rating descending.
 */
export function parseChecksCounters(
    data: Record<string, { n: number; p: number; d: number }>,
    limit: number,
): CheckCounterEntry[] {
    return Object.entries(data)
        .map(([name, { n, p, d }]) => ({
            name,
            score: (p - 4 * d) * 100,
            winRate: p * 100,
            sampleSize: Math.round(n),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
}
