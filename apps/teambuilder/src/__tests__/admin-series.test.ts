import { describe, expect, it } from "vitest";
import { rangeById } from "@/components/admin/ranges";
import { axisTicks, buildSeries, parseBucket } from "@/components/admin/series";
import { change } from "@/components/admin/totals";

describe("admin activity series", () => {
    it("reads Analytics Engine buckets as UTC", () => {
        expect(parseBucket("2026-11-12 20:00:00")).toBe(Date.UTC(2026, 10, 12, 20));
        expect(parseBucket("2026-11-12T20:00:00Z")).toBe(Date.UTC(2026, 10, 12, 20));
    });

    it("fills every column of the range, for one assistant or all of them", () => {
        const now = Date.UTC(2026, 10, 12, 23, 30);
        const rows = [
            { bucket: "2026-11-12 20:00:00", client: "claude", calls: "12", failed: "1" },
            { bucket: "2026-11-12 20:00:00", client: "chatgpt", calls: 3, failed: 0 },
            // Outside the range.
            { bucket: "2026-11-01 20:00:00", client: "claude", calls: 99, failed: 0 },
        ];
        const everyone = buildSeries(rows, rangeById("24h"), now);
        expect(everyone).toHaveLength(25);
        expect(everyone.at(-1)?.time).toBe(Date.UTC(2026, 10, 12, 23));
        expect(everyone.at(-4)).toEqual({ time: Date.UTC(2026, 10, 12, 20), calls: 15, failed: 1 });
        expect(everyone.reduce((sum, point) => sum + point.calls, 0)).toBe(15);
        expect(buildSeries(rows, rangeById("24h"), now, "claude").at(-4)?.calls).toBe(12);
    });

    it.each([
        ["1h", 13],
        ["7d", 29],
        ["90d", 91],
    ])("draws %s as %i columns with few labels", (id, columns) => {
        const range = rangeById(id);
        const points = buildSeries([], range, Date.UTC(2026, 10, 18, 12, 1));
        expect(points).toHaveLength(columns);
        expect(axisTicks(points, range).length).toBeLessThanOrEqual(8);
    });

    it("labels days, not columns, over a week", () => {
        const range = rangeById("7d");
        const ticks = axisTicks(buildSeries([], range, Date.UTC(2026, 10, 18, 12, 1)), range);
        expect(new Set(ticks.map((tick) => tick.text)).size).toBe(ticks.length);
        const gaps = ticks.slice(1).map((tick, i) => Math.round((tick.at - ticks[i].at) * 29));
        expect(new Set(gaps)).toEqual(new Set([4]));
    });

    it("compares only with a period big enough to mean something", () => {
        expect(change(30, 20)).toBe("+50%");
        expect(change(15, 20)).toBe("−25%");
        expect(change(100, 19)).toBeNull();
    });
});
