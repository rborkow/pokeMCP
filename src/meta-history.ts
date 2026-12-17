/**
 * Usage history over time (D1 time-series).
 *
 * KV (POKEMON_STATS) holds the current month; META_DB holds one snapshot per
 * (format, month), written by the backfill and append scripts. This module is
 * the D1 reads and the trend computations the connector's trend tools build on
 * (src/connector/trends.ts).
 *
 * NOTE: a regulation only has history for the months its ladder was active.
 */
import { BoundedTtlCache } from "./bounded-cache.js";

// --- Config & cache ---

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (mirrors stats.ts)
// One entry per format's month list or per monthly board (a few hundred rows).
// Capped because every session on a machine shares it.
const cache = new BoundedTtlCache<unknown>(48, CACHE_TTL_MS);

export type HistorySource = "smogon-chaos" | "munchstats-champions";
export type HistoryCadence = "monthly" | "weekly";

export const SMOGON_SOURCE: HistorySource = "smogon-chaos";
export const MUNCHSTATS_SOURCE: HistorySource = "munchstats-champions";
// Three snapshots is the least a trend line can be fitted to. Regulations
// last about three months, so a higher minimum meant momentum was never
// available for the regulation people are actually playing.
export const MIN_MOMENTUM_HISTORY = 3;
/** With only two snapshots, momentum falls back to the straight change between them. */
export const MIN_MOMENTUM_FALLBACK = 2;
export const ENTRY_THRESHOLD = 0.02; // 2% usage to count as a meaningful entrant/dropout
const MOMENTUM_RELEVANCE = 0.02; // only track momentum for mons reaching ~2% usage
/** For rank-only sources (in-game Champions), track entrants/momentum inside the top 50. */
export const RANK_ENTRY_THRESHOLD = 50;
const RANK_MOMENTUM_RELEVANCE = 50;

// --- Types ---

export interface BoardRow {
    pokemon_id: string;
    display_name: string;
    usage: number;
    rank: number;
    raw_count: number | null;
}

export interface MoverMetric {
    name: string;
    latest: number;
    delta: number;
    slope: number;
    ewma: number;
    volatility: number;
    acceleration: number;
}

// --- Small helpers ---

async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit !== undefined) return hit as T;
    const data = await fn();
    cache.set(key, data);
    return data;
}

/** Months since year 0 for a "YYYY-MM" snapshot date, for measuring gaps between snapshots. */
export function monthIndex(date: string): number {
    const [y, m] = date.split("-").map(Number);
    return y * 12 + (m - 1);
}

/**
 * Monotonic period index for measuring distance between snapshot dates.
 * Monthly dates ("YYYY-MM") return months since year 0; weekly dates ("YYYY-MM-DD")
 * return integer weeks since the Unix epoch.
 */
export function snapshotPeriodIndex(date: string, cadence?: HistoryCadence): number {
    const mode: HistoryCadence = cadence ?? (date.length >= 10 ? "weekly" : "monthly");
    if (mode === "monthly") return monthIndex(date);
    const [y, m, d = 1] = date.split("-").map(Number);
    return Date.UTC(y, m - 1, d) / (7 * 86_400_000);
}

/** Nearest available snapshot date (by period distance) to a requested date. */
function nearest(dates: string[], target: string, cadence?: HistoryCadence): string {
    const mode: HistoryCadence = cadence ?? (dates[0]?.length >= 10 ? "weekly" : "monthly");
    let best = dates[0];
    let bestDiff = Number.POSITIVE_INFINITY;
    const targetIdx = snapshotPeriodIndex(target, mode);
    for (const d of dates) {
        const diff = Math.abs(snapshotPeriodIndex(d, mode) - targetIdx);
        if (diff < bestDiff) {
            bestDiff = diff;
            best = d;
        }
    }
    return best;
}

export function resolveRange(
    dates: string[],
    args: { from?: string; to?: string; window?: number },
    defaultWindow: number,
    cadence?: HistoryCadence,
): { from: string; to: string; inRange: string[] } {
    const to = args.to
        ? dates.includes(args.to)
            ? args.to
            : nearest(dates, args.to, cadence)
        : dates[dates.length - 1];
    let from: string;
    if (args.from) {
        from = dates.includes(args.from) ? args.from : nearest(dates, args.from, cadence);
    } else {
        const w = args.window && args.window > 0 ? args.window : defaultWindow;
        const toIdx = dates.indexOf(to);
        from = dates[Math.max(0, toIdx - (w - 1))];
    }
    if (from > to) [from] = [to];
    const inRange = dates.filter((d) => d >= from && d <= to);
    return { from, to, inRange };
}

// --- Stats math (descriptive "prediction" — deterministic, explainable) ---

function linregSlope(y: number[]): number {
    const n = y.length;
    if (n < 2) return 0;
    const xMean = (n - 1) / 2;
    const yMean = y.reduce((s, v) => s + v, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
        num += (i - xMean) * (y[i] - yMean);
        den += (i - xMean) ** 2;
    }
    return den === 0 ? 0 : num / den; // slope per month, in usage fraction
}

function ewma(y: number[], alpha: number): number {
    let e = y[0];
    for (let i = 1; i < y.length; i++) e = alpha * y[i] + (1 - alpha) * e;
    return e;
}

function volatility(y: number[]): number {
    if (y.length < 2) return 0;
    const diffs: number[] = [];
    for (let i = 1; i < y.length; i++) diffs.push(y[i] - y[i - 1]);
    const mean = diffs.reduce((s, v) => s + v, 0) / diffs.length;
    const variance = diffs.reduce((s, v) => s + (v - mean) ** 2, 0) / diffs.length;
    return Math.sqrt(variance);
}

function acceleration(y: number[]): number {
    if (y.length < 3) return 0;
    const mid = Math.floor(y.length / 2);
    return linregSlope(y.slice(mid)) - linregSlope(y.slice(0, mid + 1));
}

// --- D1 access ---

export function hasDb(env: Env): boolean {
    return Boolean((env as { META_DB?: unknown }).META_DB);
}

export async function getDates(
    env: Env,
    format: string,
    source: HistorySource = SMOGON_SOURCE,
): Promise<string[]> {
    return cached(`dates:${source}:${format}`, async () => {
        const res = await env.META_DB.prepare(
            "SELECT date FROM meta_snapshot WHERE format = ? AND source = ? ORDER BY date",
        )
            .bind(format, source)
            .all();
        return ((res.results as { date: string }[]) || []).map((r) => r.date);
    });
}

export async function getBoard(
    env: Env,
    format: string,
    date: string,
    source: HistorySource = SMOGON_SOURCE,
): Promise<BoardRow[]> {
    return cached(`board:${source}:${format}:${date}`, async () => {
        const res = await env.META_DB.prepare(
            "SELECT pokemon_id, display_name, usage, rank, raw_count FROM usage_snapshot " +
                "WHERE format = ? AND source = ? AND date = ? ORDER BY rank",
        )
            .bind(format, source, date)
            .all<BoardRow>();
        return res.results || [];
    });
}

/** One Pokémon's usage and rank between two snapshot dates (inclusive). */
export async function getUsageSeries(
    env: Env,
    format: string,
    pokemonId: string,
    from: string,
    to: string,
    source: HistorySource = SMOGON_SOURCE,
): Promise<{ date: string; display_name: string; usage: number; rank: number }[]> {
    const res = await env.META_DB.prepare(
        "SELECT date, display_name, usage, rank FROM usage_snapshot " +
            "WHERE format = ? AND source = ? AND pokemon_id = ? AND date BETWEEN ? AND ? " +
            "ORDER BY date",
    )
        .bind(format, source, pokemonId, from, to)
        .all<{ date: string; display_name: string; usage: number; rank: number }>();
    return res.results || [];
}

// --- Shared computations ---

export interface ShiftResult {
    risers: { name: string; delta: number; fromU: number; toU: number; toRank: number }[];
    fallers: { name: string; delta: number; fromU: number; toU: number; toRank: number }[];
    entrants: BoardRow[];
    dropouts: BoardRow[];
}

export interface RankShiftResult {
    risers: { name: string; rankDelta: number; fromRank: number; toRank: number }[];
    fallers: { name: string; rankDelta: number; fromRank: number; toRank: number }[];
    entrants: BoardRow[];
    dropouts: BoardRow[];
}

export async function computeShifts(
    env: Env,
    format: string,
    from: string,
    to: string,
    limit: number,
    source: HistorySource = SMOGON_SOURCE,
): Promise<ShiftResult> {
    const [fromBoard, toBoard] = await Promise.all([
        getBoard(env, format, from, source),
        getBoard(env, format, to, source),
    ]);
    const fromMap = new Map(fromBoard.map((r) => [r.pokemon_id, r]));
    const toMap = new Map(toBoard.map((r) => [r.pokemon_id, r]));

    const movers: ShiftResult["risers"] = [];
    for (const [id, t] of toMap) {
        const f = fromMap.get(id);
        if (f) {
            movers.push({
                name: t.display_name,
                delta: t.usage - f.usage,
                fromU: f.usage,
                toU: t.usage,
                toRank: t.rank,
            });
        }
    }

    return {
        risers: movers
            .filter((m) => m.delta > 0)
            .sort((a, b) => b.delta - a.delta)
            .slice(0, limit),
        fallers: movers
            .filter((m) => m.delta < 0)
            .sort((a, b) => a.delta - b.delta)
            .slice(0, limit),
        entrants: toBoard
            .filter((r) => !fromMap.has(r.pokemon_id) && r.usage >= ENTRY_THRESHOLD)
            .sort((a, b) => b.usage - a.usage)
            .slice(0, limit),
        dropouts: fromBoard
            .filter((r) => !toMap.has(r.pokemon_id) && r.usage >= ENTRY_THRESHOLD)
            .sort((a, b) => b.usage - a.usage)
            .slice(0, limit),
    };
}

/**
 * Compare two snapshots for a rank-only source (e.g. Champions in-game rankings).
 * Positive `rankDelta` means moving up toward #1 (`fromRank - toRank > 0`).
 * Only Pokémon inside `RANK_ENTRY_THRESHOLD` at either endpoint are ranked as movers.
 */
export async function computeRankShifts(
    env: Env,
    format: string,
    from: string,
    to: string,
    limit: number,
    source: HistorySource = MUNCHSTATS_SOURCE,
): Promise<RankShiftResult> {
    const [fromBoard, toBoard] = await Promise.all([
        getBoard(env, format, from, source),
        getBoard(env, format, to, source),
    ]);
    const fromMap = new Map(fromBoard.map((r) => [r.pokemon_id, r]));
    const toMap = new Map(toBoard.map((r) => [r.pokemon_id, r]));

    const movers: RankShiftResult["risers"] = [];
    for (const [id, t] of toMap) {
        const f = fromMap.get(id);
        if (f && (f.rank <= RANK_ENTRY_THRESHOLD || t.rank <= RANK_ENTRY_THRESHOLD)) {
            movers.push({
                name: t.display_name,
                rankDelta: f.rank - t.rank,
                fromRank: f.rank,
                toRank: t.rank,
            });
        }
    }

    return {
        risers: movers
            .filter((m) => m.rankDelta > 0)
            .sort((a, b) => b.rankDelta - a.rankDelta || a.toRank - b.toRank)
            .slice(0, limit),
        fallers: movers
            .filter((m) => m.rankDelta < 0)
            .sort((a, b) => a.rankDelta - b.rankDelta || a.toRank - b.toRank)
            .slice(0, limit),
        entrants: toBoard
            .filter((r) => !fromMap.has(r.pokemon_id) && r.rank <= RANK_ENTRY_THRESHOLD)
            .sort((a, b) => a.rank - b.rank)
            .slice(0, limit),
        dropouts: fromBoard
            .filter((r) => !toMap.has(r.pokemon_id) && r.rank <= RANK_ENTRY_THRESHOLD)
            .sort((a, b) => a.rank - b.rank)
            .slice(0, limit),
    };
}

export async function computeMomentum(
    env: Env,
    format: string,
    from: string,
    to: string,
    minPoints = MIN_MOMENTUM_HISTORY,
    source: HistorySource = SMOGON_SOURCE,
): Promise<MoverMetric[]> {
    const res = await env.META_DB.prepare(
        "SELECT date, pokemon_id, display_name, usage FROM usage_snapshot " +
            "WHERE format = ? AND source = ? AND date BETWEEN ? AND ? ORDER BY pokemon_id, date",
    )
        .bind(format, source, from, to)
        .all();
    const rows =
        (res.results as { pokemon_id: string; display_name: string; usage: number }[]) || [];

    const series = new Map<string, { name: string; usages: number[] }>();
    for (const r of rows) {
        let s = series.get(r.pokemon_id);
        if (!s) {
            s = { name: r.display_name, usages: [] };
            series.set(r.pokemon_id, s);
        }
        s.usages.push(r.usage);
    }

    const metrics: MoverMetric[] = [];
    for (const s of series.values()) {
        const { usages } = s;
        if (usages.length < minPoints) continue;
        const latest = usages[usages.length - 1];
        const earliest = usages[0];
        if (latest < MOMENTUM_RELEVANCE && earliest < MOMENTUM_RELEVANCE) continue;
        metrics.push({
            name: s.name,
            latest,
            delta: latest - earliest,
            slope: linregSlope(usages),
            ewma: ewma(usages, 0.5),
            volatility: volatility(usages),
            acceleration: acceleration(usages),
        });
    }
    return metrics;
}

/**
 * Fit rank momentum across snapshots for rank-only sources (e.g. Champions in-game).
 * Sign convention matches `computeMomentum`: positive `slope` / `delta` = climbing
 * toward #1 (ranks gained per snapshot). `latest` is the latest positive rank (#1 = 1).
 */
export async function computeRankMomentum(
    env: Env,
    format: string,
    from: string,
    to: string,
    minPoints = MIN_MOMENTUM_HISTORY,
    source: HistorySource = MUNCHSTATS_SOURCE,
): Promise<MoverMetric[]> {
    const res = await env.META_DB.prepare(
        "SELECT date, pokemon_id, display_name, rank FROM usage_snapshot " +
            "WHERE format = ? AND source = ? AND date BETWEEN ? AND ? ORDER BY pokemon_id, date",
    )
        .bind(format, source, from, to)
        .all();
    const rows =
        (res.results as { pokemon_id: string; display_name: string; rank: number }[]) || [];

    const series = new Map<string, { name: string; ranks: number[] }>();
    for (const r of rows) {
        let s = series.get(r.pokemon_id);
        if (!s) {
            s = { name: r.display_name, ranks: [] };
            series.set(r.pokemon_id, s);
        }
        s.ranks.push(r.rank);
    }

    const metrics: MoverMetric[] = [];
    for (const s of series.values()) {
        const { ranks } = s;
        if (ranks.length < minPoints) continue;
        const latest = ranks[ranks.length - 1];
        const earliest = ranks[0];
        if (latest > RANK_MOMENTUM_RELEVANCE && earliest > RANK_MOMENTUM_RELEVANCE) continue;
        // Negate rank so higher values = more popular (climbing toward #1).
        const inverted = ranks.map((r) => -r);
        metrics.push({
            name: s.name,
            latest,
            delta: earliest - latest,
            slope: linregSlope(inverted),
            ewma: -ewma(inverted, 0.5),
            volatility: volatility(ranks),
            acceleration: acceleration(inverted),
        });
    }
    return metrics;
}
