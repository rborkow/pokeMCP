/** `structuredContent` of the get_usage_trend tool (see its outputSchema). */
export interface TrendPoint {
    /** YYYY-MM (monthly) or YYYY-MM-DD (weekly) */
    month: string;
    /** Share of teams, 0–100 */
    usagePercent: number;
    rank: number;
}

export interface UsageTrendData {
    pokemon: string;
    format?: string;
    formatName?: string;
    source?: "smogon-chaos" | "munchstats-champions";
    cadence?: "monthly" | "weekly";
    metric?: "usage" | "rank";
    from: string;
    to: string;
    points: TrendPoint[];
    netChangePoints: number;
    netRankChange?: number;
    peak: { month: string; usagePercent: number };
    peakRank?: { date: string; rank: number };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null;
const isMonth = (value: unknown): value is string =>
    typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(value);
const isAmount = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;
/** A share of teams: 0–100. */
const isPercent = (value: unknown): value is number => isAmount(value) && value <= 100;
const isOptionalString = (value: unknown) => value === undefined || typeof value === "string";

/**
 * Whether a tool result has everything the chart reads. A host could hand the
 * view an error result or a result from an older server; show a message then
 * instead of throwing. Checks every point, because the chart places points by
 * calendar month: one malformed month or a non-number would draw NaN
 * coordinates. Months must also ascend, as the tool returns them. Every string
 * the view renders is checked to be one: the Pokémon, the regulation's name and
 * id, and each month.
 */
export function isUsageTrendData(value: unknown): value is UsageTrendData {
    if (!isObject(value)) return false;
    const { pokemon, points, peak } = value;
    if (typeof pokemon !== "string") return false;
    if (!isOptionalString(value.format) || !isOptionalString(value.formatName)) return false;
    // The subtitle and the x-axis cover `from` to `to`.
    if (!isMonth(value.from) || !isMonth(value.to) || value.from > value.to) return false;
    if (!isObject(peak) || !isMonth(peak.month) || !isPercent(peak.usagePercent)) return false;
    if (!Array.isArray(points) || points.length === 0) return false;
    return points.every(
        (point, i) =>
            isObject(point) &&
            isMonth(point.month) &&
            isPercent(point.usagePercent) &&
            isAmount(point.rank) &&
            // "YYYY-MM" strings order the same as the months they name.
            (i === 0 || (points[i - 1] as TrendPoint).month < point.month),
    );
}
