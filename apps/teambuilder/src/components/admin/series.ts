import { toNumber } from "./format";
import type { Range } from "./ranges";

export interface BucketRow {
    bucket: string;
    client: string;
    calls: number | string;
    failed: number | string;
}

export interface Point {
    /** Column start, epoch milliseconds. */
    time: number;
    calls: number;
    failed: number;
}

/**
 * Analytics Engine returns buckets as "2026-11-12 20:00:00" in UTC, with no
 * zone. `new Date()` reads that as local time (and Safari refuses it), so the
 * zone is added explicitly.
 */
export function parseBucket(bucket: string): number {
    const trimmed = String(bucket).trim();
    const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed);
    return new Date(trimmed.replace(" ", "T") + (hasZone ? "" : "Z")).getTime();
}

/**
 * One point per column across the whole range, with empty columns as zero, so
 * every assistant's row shares the same time axis. Leave `client` out for all.
 */
export function buildSeries(
    rows: BucketRow[],
    range: Range,
    now: number,
    client?: string,
): Point[] {
    const slotOf = (time: number) => Math.floor(time / range.step) * range.step;
    const points: Point[] = [];
    for (let time = slotOf(now - range.length); time <= slotOf(now); time += range.step) {
        points.push({ time, calls: 0, failed: 0 });
    }
    for (const row of rows) {
        if (client !== undefined && row.client !== client) continue;
        const index = (slotOf(parseBucket(row.bucket)) - points[0].time) / range.step;
        const point = points[index];
        if (!point) continue;
        point.calls += toNumber(row.calls);
        point.failed += toNumber(row.failed);
    }
    return points;
}

/** Column label: the time within a day, otherwise the date. Days are UTC, times are local. */
export function columnLabel(time: number, range: Range): string {
    const date = new Date(time);
    if (range.step === 86_400_000) {
        return `${date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })} (UTC)`;
    }
    return date.toLocaleString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
}

/**
 * Axis labels: at most `max`, evenly spaced, as a position (0 to 1) and text.
 * Ranges of several days are labeled where a day starts.
 */
export function axisTicks(points: Point[], range: Range, max = 8) {
    const day = 86_400_000;
    const daily = range.step === day;
    const text = (time: number) =>
        range.length <= day
            ? new Date(time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
            : new Date(time).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                  ...(daily ? { timeZone: "UTC" } : {}),
              });
    const ticks = points
        .map((point, i) => ({ at: i / points.length, text: text(point.time) }))
        .filter(
            (tick, i, all) => range.length <= day || (i > 0 && tick.text !== all[i - 1].text),
        );
    const every = Math.ceil(ticks.length / max);
    return ticks.filter((_, i) => i % every === 0);
}
