/**
 * get_usage_trend results for the preview page and tests.
 *
 * The first two are real production results (2026-12-01). A Champions
 * regulation only runs for two or three months, so these short series are the
 * common case. The other two are SYNTHETIC, made up to exercise states the
 * live data doesn't reach yet.
 */
import type { UsageTrendData } from "./types.js";

/** Real: Incineroar in Regulation M-C, two months. */
export const USAGE_TREND_FIXTURE: UsageTrendData = {
    pokemon: "Incineroar",
    format: "champions-regmc",
    formatName: "Pokémon Champions — Regulation M-C",
    from: "2026-09",
    to: "2026-10",
    points: [
        { month: "2026-09", usagePercent: 30.67, rank: 3 },
        { month: "2026-10", usagePercent: 31.83, rank: 3 },
    ],
    netChangePoints: 1.16,
    peak: { month: "2026-10", usagePercent: 31.83 },
};

/** Real: Incineroar in Regulation M-A, three months with a dip in the middle. */
export const USAGE_TREND_REGMA_FIXTURE: UsageTrendData = {
    pokemon: "Incineroar",
    format: "champions-regma",
    formatName: "Pokémon Champions — Regulation M-A",
    from: "2026-04",
    to: "2026-06",
    points: [
        { month: "2026-04", usagePercent: 36.83, rank: 3 },
        { month: "2026-05", usagePercent: 25.11, rank: 6 },
        { month: "2026-06", usagePercent: 35.03, rank: 4 },
    ],
    netChangePoints: -1.8,
    peak: { month: "2026-04", usagePercent: 36.83 },
};

/** Real: Incineroar in Regulation M-D's first week of in-game rankings (2026-12-21). */
export const USAGE_TREND_RANK_ONE_FIXTURE: UsageTrendData = {
    pokemon: "Incineroar",
    format: "champions-regmd",
    formatName: "Pokémon Champions — Regulation M-D",
    source: "munchstats-champions",
    cadence: "weekly",
    metric: "rank",
    from: "2026-12-14",
    to: "2026-12-14",
    points: [{ month: "2026-12-14", usagePercent: 0, rank: 10 }],
    netChangePoints: 0,
    netRankChange: 0,
    peak: { month: "2026-12-14", usagePercent: 0 },
    peakRank: { date: "2026-12-14", rank: 10 },
};

/** SYNTHETIC: four weeks of in-game rankings across a year boundary. */
export const USAGE_TREND_RANK_FIXTURE: UsageTrendData = {
    ...USAGE_TREND_RANK_ONE_FIXTURE,
    to: "2027-01-04",
    points: [
        { month: "2026-12-14", usagePercent: 0, rank: 10 },
        { month: "2026-12-21", usagePercent: 0, rank: 7 },
        { month: "2026-12-28", usagePercent: 0, rank: 4 },
        { month: "2027-01-04", usagePercent: 0, rank: 6 },
    ],
    netRankChange: 4,
    peak: { month: "2026-12-28", usagePercent: 0 },
    peakRank: { date: "2026-12-28", rank: 4 },
};

/**
 * SYNTHETIC series builder: one point per value, consecutive months from
 * `start` (YYYY-MM). Ranks are invented from the usage. Not production data.
 */
export function syntheticTrend(values: number[], start: string): UsageTrendData {
    const first = Number(start.slice(0, 4)) * 12 + Number(start.slice(5, 7)) - 1;
    const points = values.map((usagePercent, i) => {
        const index = first + i;
        const month = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
        return { month, usagePercent, rank: Math.max(1, Math.round(40 - usagePercent)) };
    });
    const peak = points.reduce((best, p) => (p.usagePercent > best.usagePercent ? p : best));
    const last = points[points.length - 1];
    return {
        pokemon: "Incineroar",
        format: "champions-regmc",
        formatName: "Pokémon Champions — Regulation M-C",
        from: points[0].month,
        to: last.month,
        points,
        netChangePoints: Math.round((last.usagePercent - points[0].usagePercent) * 100) / 100,
        peak: { month: peak.month, usagePercent: peak.usagePercent },
    };
}

/** SYNTHETIC: the first month of a regulation, cut down from the real M-C result. */
export const USAGE_TREND_ONE_FIXTURE: UsageTrendData = {
    ...USAGE_TREND_FIXTURE,
    from: "2026-10",
    points: [USAGE_TREND_FIXTURE.points[1]],
    netChangePoints: 0,
};

/** SYNTHETIC: twelve months across a year boundary, peaking mid-series. */
export const USAGE_TREND_LONG_FIXTURE: UsageTrendData = syntheticTrend(
    [22.4, 24.1, 27.9, 31.2, 33.6, 37.45, 35.8, 34.2, 30.9, 29.4, 30.67, 31.83],
    "2025-11",
);
