import { formatPercent, toNumber } from "./format";
import type { Period } from "./types";

interface Row {
    period: Period;
    client: string;
}

/** Sum one column over a period, for one client or all of them. */
export function sum<T extends Row>(
    rows: T[],
    column: keyof T,
    period: Period,
    client?: string | null,
): number {
    return rows.reduce(
        (total, row) =>
            row.period === period && (client == null || row.client === client)
                ? total + toNumber(row[column])
                : total,
        0,
    );
}

/** Too few calls to say anything with a percentage. */
const MIN_BASE = 20;

/** "+12%", or null when the earlier period is too small to compare with. */
export function change(current: number, previous: number): string | null {
    if (previous < MIN_BASE) return null;
    const percent = Math.round(((current - previous) / previous) * 100);
    if (percent === 0) return "0%";
    return `${percent > 0 ? "+" : "−"}${Math.abs(percent).toLocaleString()}%`;
}

export const failureRate = (failed: number, calls: number) => formatPercent(failed, calls);

/** Worth a look: a tenth of the calls fail, and more than a handful of them. */
export const failsOften = (failed: number, calls: number) => failed >= 5 && failed / calls >= 0.1;
