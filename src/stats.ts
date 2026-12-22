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

// How long a Cloudflare location keeps a stats key before reading it from KV's central
// store again. The default is a minute, so at this traffic most reads were cold. The data
// changes weekly at most; an upload, or a key that did not exist before, takes up to this
// long to show.
const KV_READ = { type: "json", cacheTtl: 3600 } as const;

// Format indexes are small (info + a usage map) and there is one per regulation.
const indexCache = new BoundedTtlCache<FormatIndex>(8, CACHE_TTL_MS);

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

    try {
        const index = (await env.POKEMON_STATS.get(
            `${format}:_index`,
            KV_READ,
        )) as FormatIndex | null;
        if (index && index.version === 2) {
            indexCache.set(format, index);
            return index;
        }
    } catch (e) {
        console.error(`Error fetching index for ${format}:`, e);
    }

    return null;
}

/** The Mega Evolutions of the regulation an in-game stats key belongs to; null for Smogon's keys. */
function inGameMegaForms(format: string): readonly MegaForm[] | null {
    const prefix = `${MUNCHSTATS_KV_PREFIX}:`;
    if (!format.startsWith(prefix)) return null;
    return getRegulation(format.slice(prefix.length))?.megaForms ?? [];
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
    const pokemonId = toID(pokemonName);
    const megaForms = inGameMegaForms(format);
    const mega = megaForms?.find((f) => toID(f.megaName) === pokemonId);
    if (megaForms && mega) {
        const base = await readPokemonStats(rankedAs(mega), format, env);
        return base && megaRecord(base, mega);
    }
    const cacheKey = `${format}:${pokemonId}`;

    const cached = pokemonCache.get(cacheKey);
    if (cached) return cached;

    // Share a read that is already under way. Several tool calls can ask for
    // the same Pokémon at once, and each record is large: without this, every
    // caller would hold its own parsed copy.
    const pending = inFlight.get(cacheKey);
    if (pending) return pending;

    const read = (async () => {
        const stored = (await env.POKEMON_STATS.get(
            `${format}:${pokemonId}`,
            KV_READ,
        )) as PokemonStats | null;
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
