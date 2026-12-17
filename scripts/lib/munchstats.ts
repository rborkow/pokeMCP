/**
 * Shared parser, normalizer, and D1 row builder for MunchStats Champions
 * in-game usage rankings (`munchstats.com/api/{format}/0/{pokemon}`).
 *
 * In-game Pokémon Champions rankings report 1-based rank (#1, #2, …) across
 * the full eligible roster plus per-Pokémon percentage breakdowns for Moves,
 * Items, Abilities, Natures, Stat Point Spreads, and top-10 ranked Teammates.
 *
 * Normalizing into a Chaos-compatible structure lets us reuse `buildSnapshotSql`
 * and the `POKEMON_STATS` KV v2 layout (`munchstats:{regulationId}:*`) with
 * zero schema changes.
 */
import type { ChaosToRowsResult, UsageSnapshotRow } from "./chaos-to-rows.js";

export const MUNCHSTATS_SOURCE = "munchstats-champions";
export const MUNCHSTATS_CACHE_DIR = "src/cached-munchstats";
export const MUNCHSTATS_KV_PREFIX = "munchstats";
/** Populate compact `set_json` in D1 for the top N ranked Pokémon. */
export const MUNCHSTATS_SET_RANK_CUTOFF = 60;

export interface MunchstatsApiResponse {
    selected_format: [string, string];
    selected_pokemon: string;
    is_champions: boolean;
    is_champions_game: boolean;
    champions_slug?: string;
    champions_updated?: string;
    champions_attribution?: string;
    trend_kind?: string;
    trend_months?: string[];
    trend_usage?: number[];
    pokemon_names: [string, string, ...unknown[]][];
    moves_list?: [string, string, ...unknown[]][];
    items_list?: [string, string, ...unknown[]][];
    abilities_list?: [string, string, ...unknown[]][];
    natures_list?: [string, string, ...unknown[]][];
    spreads_list?: [string, string, ...unknown[]][];
    teammates_list?: [string, string, ...unknown[]][];
}

export interface NormalizedMunchstatsPokemon {
    displayName: string;
    rank: number;
    usage: number;
    Abilities?: Record<string, number>;
    Items?: Record<string, number>;
    Moves?: Record<string, number>;
    Natures?: Record<string, number>;
    Spreads?: Record<string, number>;
    Teammates?: Record<string, number>;
}

export interface MunchstatsCacheFile {
    regulationId: string;
    munchstatsFormatId: string;
    /** ISO Monday (YYYY-MM-DD) for the weekly snapshot slice. */
    date: string;
    fetchedAt: string;
    source: typeof MUNCHSTATS_SOURCE;
    championsUpdated: string;
    attribution: string;
    data: {
        info: {
            metagame: string;
            cutoff: number;
            "number of battles": number;
            source: typeof MUNCHSTATS_SOURCE;
            usageKind: "rank";
            fetchedAt: string;
            championsUpdated: string;
            attribution: string;
        };
        data: Record<string, NormalizedMunchstatsPokemon>;
    };
}

export function toID(text: string): string {
    return text.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * ISO Monday (`YYYY-MM-DD`, UTC) for a given date. Anchoring weekly snapshots
 * to Monday keeps intervals uniform (7 days) and makes mid-week manual re-runs
 * idempotent via D1's `(format, date, source)` primary key.
 */
export function isoMonday(date: Date = new Date()): string {
    const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const day = d.getUTCDay(); // 0 = Sun, 1 = Mon, ...
    const diffToMonday = day === 0 ? -6 : 1 - day;
    d.setUTCDate(d.getUTCDate() + diffToMonday);
    return d.toISOString().slice(0, 10);
}

/** Parse a MunchStats rank label like `"#1"` or `"#42"` into a positive integer. */
export function parseRank(label: unknown): number | null {
    if (typeof label !== "string") return null;
    const match = /^#(\d+)$/.exec(label.trim());
    if (!match) return null;
    const rank = Number.parseInt(match[1], 10);
    return Number.isFinite(rank) && rank > 0 ? rank : null;
}

/** Parse `[["Grassy Glide", "98.0", ...], ...]` into `{ "Grassy Glide": 98.0 }`. */
export function parsePercentList(
    list: [string, string, ...unknown[]][] | undefined,
): Record<string, number> {
    const out: Record<string, number> = {};
    if (!Array.isArray(list)) return out;
    for (const entry of list) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const name = String(entry[0] ?? "").trim();
        const pct = Number.parseFloat(String(entry[1] ?? ""));
        if (!name || name === "Nothing" || !Number.isFinite(pct) || pct <= 0) continue;
        out[name] = pct;
    }
    return out;
}

/**
 * Convert MunchStats `spreads_list` (`[["32/32/0/0/0/2", "7.0"], ...]`) into
 * `{ "Adamant:32/32/0/0/0/2": 7.0 }` using the most common nature when known,
 * or bare `"32/32/0/0/0/2"` if no nature breakdown was returned.
 */
export function parseSpreadsList(
    list: [string, string, ...unknown[]][] | undefined,
    natures: Record<string, number>,
): Record<string, number> {
    const out: Record<string, number> = {};
    if (!Array.isArray(list)) return out;
    const topNature = Object.entries(natures).sort(([, a], [, b]) => b - a)[0]?.[0];
    for (const entry of list) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const spread = String(entry[0] ?? "").trim();
        const pct = Number.parseFloat(String(entry[1] ?? ""));
        if (!spread || !Number.isFinite(pct) || pct <= 0) continue;
        const key = topNature && !spread.includes(":") ? `${topNature}:${spread}` : spread;
        out[key] = pct;
    }
    return out;
}

/**
 * Convert MunchStats `teammates_list` (`[["Heatran", "#1", ...], ...]`) into
 * descending weights (`#1` -> 10, `#2` -> 9, ...) so top-N sorting preserves
 * the exact teammate ranking order.
 */
export function parseTeammatesList(
    list: [string, string, ...unknown[]][] | undefined,
): Record<string, number> {
    const out: Record<string, number> = {};
    if (!Array.isArray(list) || list.length === 0) return out;
    const total = list.length;
    for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const name = String(entry[0] ?? "").trim();
        if (!name) continue;
        const rank = parseRank(entry[1]) ?? i + 1;
        out[name] = Math.max(1, total - rank + 1);
    }
    return out;
}

/**
 * Build a normalized weekly cache file from a seed MunchStats API response
 * (which provides the full ranked board) plus optional per-Pokémon detail responses.
 */
export function normalizeMunchstatsSnapshot(params: {
    regulationId: string;
    munchstatsFormatId: string;
    seed: MunchstatsApiResponse;
    details: Map<string, MunchstatsApiResponse>;
    date?: string;
    fetchedAt?: string;
}): MunchstatsCacheFile {
    const { regulationId, munchstatsFormatId, seed, details } = params;
    const fetchedAt = params.fetchedAt ?? new Date().toISOString();
    const date = params.date ?? isoMonday(new Date(fetchedAt));
    const championsUpdated = (seed.champions_updated ?? "").trim();
    const attribution =
        (seed.champions_attribution ?? "").trim() || "Battle data captured in-game by MunchStats";

    const pokemonData: Record<string, NormalizedMunchstatsPokemon> = {};
    for (let i = 0; i < seed.pokemon_names.length; i++) {
        const row = seed.pokemon_names[i];
        if (!Array.isArray(row) || row.length < 2) continue;
        const name = String(row[0] ?? "").trim();
        if (!name) continue;
        const rank = parseRank(row[1]) ?? i + 1;
        const detail = details.get(name);
        const entry: NormalizedMunchstatsPokemon = {
            displayName: name,
            rank,
            usage: 0,
        };
        if (detail) {
            const abilities = parsePercentList(detail.abilities_list);
            const items = parsePercentList(detail.items_list);
            const moves = parsePercentList(detail.moves_list);
            const natures = parsePercentList(detail.natures_list);
            const spreads = parseSpreadsList(detail.spreads_list, natures);
            const teammates = parseTeammatesList(detail.teammates_list);
            if (Object.keys(abilities).length > 0) entry.Abilities = abilities;
            if (Object.keys(items).length > 0) entry.Items = items;
            if (Object.keys(moves).length > 0) entry.Moves = moves;
            if (Object.keys(natures).length > 0) entry.Natures = natures;
            if (Object.keys(spreads).length > 0) entry.Spreads = spreads;
            if (Object.keys(teammates).length > 0) entry.Teammates = teammates;
        }
        pokemonData[name] = entry;
    }

    return {
        regulationId,
        munchstatsFormatId,
        date,
        fetchedAt,
        source: MUNCHSTATS_SOURCE,
        championsUpdated,
        attribution,
        data: {
            info: {
                metagame: regulationId,
                cutoff: 0,
                "number of battles": 0,
                source: MUNCHSTATS_SOURCE,
                usageKind: "rank",
                fetchedAt,
                championsUpdated,
                attribution,
            },
            data: pokemonData,
        },
    };
}

function topEntries(map: Record<string, number> | undefined, limit: number): [string, number][] {
    if (!map) return [];
    return Object.entries(map)
        .sort(([, a], [, b]) => b - a)
        .slice(0, limit);
}

function buildMunchstatsSetJson(entry: NormalizedMunchstatsPokemon): string | null {
    const abilities = topEntries(entry.Abilities, 3);
    const items = topEntries(entry.Items, 5);
    const moves = topEntries(entry.Moves, 8);
    const teammates = topEntries(entry.Teammates, 6);
    if (
        abilities.length === 0 &&
        items.length === 0 &&
        moves.length === 0 &&
        teammates.length === 0
    ) {
        return null;
    }
    return JSON.stringify({
        abilities,
        items,
        moves,
        tera: [],
        teammates,
    });
}

/**
 * Convert a normalized MunchStats cache file into `ChaosToRowsResult` so it
 * can be emitted directly by `buildSnapshotSql()` into `META_DB`.
 */
export function munchstatsToRows(cache: MunchstatsCacheFile): ChaosToRowsResult {
    const entries = Object.values(cache.data.data).sort((a, b) => a.rank - b.rank);
    const rows: UsageSnapshotRow[] = entries.map((entry) => ({
        format: cache.regulationId,
        date: cache.date,
        source: MUNCHSTATS_SOURCE,
        pokemonId: toID(entry.displayName),
        displayName: entry.displayName,
        usage: 0,
        rawCount: null,
        rank: entry.rank,
        setJson: entry.rank <= MUNCHSTATS_SET_RANK_CUTOFF ? buildMunchstatsSetJson(entry) : null,
    }));

    return {
        header: {
            format: cache.regulationId,
            date: cache.date,
            cutoff: null,
            numBattles: null,
            totalPokemon: rows.length,
            source: MUNCHSTATS_SOURCE,
            fetchedAt: cache.fetchedAt,
        },
        rows,
    };
}
