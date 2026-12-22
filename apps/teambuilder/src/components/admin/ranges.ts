const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The ranges the admin API answers for. `step` matches the column width it groups by. */
export const RANGES = [
    { id: "1h", label: "1 hour", length: HOUR, step: 5 * MINUTE, every: "5 minutes" },
    { id: "24h", label: "24 hours", length: DAY, step: HOUR, every: "hour" },
    { id: "7d", label: "7 days", length: 7 * DAY, step: 6 * HOUR, every: "6 hours" },
    { id: "30d", label: "30 days", length: 30 * DAY, step: DAY, every: "day" },
    { id: "90d", label: "90 days", length: 90 * DAY, step: DAY, every: "day" },
] as const;

export type Range = (typeof RANGES)[number];
export type RangeId = Range["id"];

export const rangeById = (id: string): Range => RANGES.find((r) => r.id === id) ?? RANGES[1];
