import { render } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import {
    syntheticTrend,
    USAGE_TREND_FIXTURE,
    USAGE_TREND_LONG_FIXTURE,
    USAGE_TREND_ONE_FIXTURE,
    USAGE_TREND_REGMA_FIXTURE,
} from "./fixture.js";
import { isUsageTrendData } from "./types.js";
import { headline, UsageTrend } from "./UsageTrend.js";

const FIXTURES = [
    USAGE_TREND_FIXTURE,
    USAGE_TREND_REGMA_FIXTURE,
    USAGE_TREND_ONE_FIXTURE,
    USAGE_TREND_LONG_FIXTURE,
];

/** The point labels drawn on the chart, as [value, rank line] pairs. */
function pointLabels(html: string): [string, string][] {
    const pattern =
        /<g class="point-label"><text[^>]*>([^<]*)<\/text><text[^>]*>([^<]*)<\/text><\/g>/g;
    return [...html.matchAll(pattern)].map((m) => [m[1], m[2]]);
}

describe("isUsageTrendData", () => {
    it("accepts the real results and the synthetic ones", () => {
        for (const fixture of FIXTURES) expect(isUsageTrendData(fixture)).toBe(true);
        // Round-tripped as a host delivers it, and without the optional format fields.
        expect(isUsageTrendData(JSON.parse(JSON.stringify(USAGE_TREND_REGMA_FIXTURE)))).toBe(true);
        const { format: _format, formatName: _formatName, ...bare } = USAGE_TREND_FIXTURE;
        expect(isUsageTrendData(bare)).toBe(true);
    });

    it("rejects results that are not a trend at all", () => {
        expect(isUsageTrendData(null)).toBe(false);
        expect(isUsageTrendData("Incineroar")).toBe(false);
        expect(isUsageTrendData({})).toBe(false);
        expect(isUsageTrendData({ ...USAGE_TREND_FIXTURE, pokemon: 7 })).toBe(false);
        expect(isUsageTrendData({ ...USAGE_TREND_FIXTURE, points: undefined })).toBe(false);
        expect(isUsageTrendData({ ...USAGE_TREND_FIXTURE, points: [] })).toBe(false);
        expect(isUsageTrendData({ ...USAGE_TREND_FIXTURE, formatName: { name: "x" } })).toBe(false);
        expect(isUsageTrendData({ ...USAGE_TREND_FIXTURE, from: "last month" })).toBe(false);
    });

    it("rejects a malformed point or peak nested inside a plausible result", () => {
        const [first, last] = USAGE_TREND_FIXTURE.points;
        const withPoints = (points: unknown[]) => ({ ...USAGE_TREND_FIXTURE, points });
        expect(isUsageTrendData(withPoints([null]))).toBe(false);
        expect(isUsageTrendData(withPoints([first, "2026-10"]))).toBe(false);
        expect(isUsageTrendData(withPoints([first, { ...last, month: "October" }]))).toBe(false);
        expect(isUsageTrendData(withPoints([first, { ...last, month: "2026-13" }]))).toBe(false);
        expect(isUsageTrendData(withPoints([first, { ...last, usagePercent: "31.83" }]))).toBe(
            false,
        );
        expect(isUsageTrendData(withPoints([first, { ...last, usagePercent: Number.NaN }]))).toBe(
            false,
        );
        expect(isUsageTrendData(withPoints([first, { ...last, rank: null }]))).toBe(false);
        expect(isUsageTrendData(withPoints([first, { month: last.month }]))).toBe(false);
        // Months must ascend: the chart places points by calendar month.
        expect(isUsageTrendData(withPoints([last, first]))).toBe(false);
        expect(isUsageTrendData(withPoints([first, first]))).toBe(false);

        expect(isUsageTrendData({ ...USAGE_TREND_FIXTURE, peak: null })).toBe(false);
        expect(isUsageTrendData({ ...USAGE_TREND_FIXTURE, peak: { month: "2026-10" } })).toBe(
            false,
        );
        expect(
            isUsageTrendData({ ...USAGE_TREND_FIXTURE, peak: { month: 10, usagePercent: 31.83 } }),
        ).toBe(false);
    });
});

describe("headline", () => {
    it("says the latest share, the change since the first month and the rank", () => {
        expect(headline(USAGE_TREND_FIXTURE)).toBe(
            "Incineroar: 31.8% of teams in October, up 1.2 points since September, rank 3",
        );
        expect(headline(USAGE_TREND_REGMA_FIXTURE)).toBe(
            "Incineroar: 35.0% of teams in June, down 1.8 points since April, rank 4",
        );
    });

    it("calls a change that rounds to nothing unchanged, never up or down 0.0", () => {
        expect(headline(syntheticTrend([30.67, 30.67], "2026-09"))).toContain(
            "unchanged since September",
        );
        const tiny = headline(syntheticTrend([30.67, 30.63], "2026-09"));
        expect(tiny).toContain("unchanged since September");
        expect(tiny).not.toContain("0.0");
    });

    it("names the years when the series crosses one", () => {
        expect(headline(USAGE_TREND_LONG_FIXTURE)).toBe(
            "Incineroar: 31.8% of teams in October 2026, up 9.4 points since November 2025, rank 8",
        );
    });

    it("has no change to report for a single month", () => {
        expect(headline(USAGE_TREND_ONE_FIXTURE)).toBe(
            "Incineroar: 31.8% of teams in October, rank 3",
        );
    });
});

describe("UsageTrend", () => {
    it("leads with the headline, the regulation and the range", () => {
        const html = render(<UsageTrend data={USAGE_TREND_REGMA_FIXTURE} />);
        expect(html).toContain(
            '<h1 class="view-title">Incineroar: 35.0% of teams in June, down 1.8 points since April, rank 4</h1>',
        );
        expect(html).toContain("Pokémon Champions — Regulation M-A · April to June 2026");
        expect(html).toContain("not a win rate");
    });

    it("labels every point of a short series with its value and rank, and marks the peak", () => {
        expect(pointLabels(render(<UsageTrend data={USAGE_TREND_FIXTURE} />))).toEqual([
            ["31.8%", "Peak · #3"],
            ["30.7%", "#3"],
        ]);
        const html = render(<UsageTrend data={USAGE_TREND_REGMA_FIXTURE} />);
        expect(pointLabels(html)).toEqual([
            ["36.8%", "Peak · #3"],
            ["25.1%", "#6"],
            ["35.0%", "#4"],
        ]);
        expect(html.match(/class="point"/g)?.length).toBe(3);
        expect(html.match(/class="peak-ring"/g)?.length).toBe(1);
        // Months on the x-axis; the y-axis starts at 0.
        for (const tick of ["Apr 2026", "May", "Jun", ">0%<", ">40%<"])
            expect(html).toContain(tick);
    });

    it("summarises the trend for assistive technology on the chart itself", () => {
        const html = render(<UsageTrend data={USAGE_TREND_REGMA_FIXTURE} />);
        expect(html).toMatch(
            /<svg[^>]*role="img"[^>]*aria-label="Incineroar: 35\.0% of teams in June, down 1\.8 points since April, rank 4\. Peak: 36\.8% in April 2026\./,
        );
    });

    it("shows one month as a stat and says why there is no line", () => {
        const html = render(<UsageTrend data={USAGE_TREND_ONE_FIXTURE} />);
        expect(html).not.toContain("<svg");
        expect(html).not.toContain("<table");
        expect(html).toContain("<dt>Share of teams</dt><dd>31.8%</dd>");
        expect(html).toContain("<dt>Usage rank</dt><dd>#3</dd>");
        expect(html).toContain("<dt>Month</dt><dd>October 2026</dd>");
        expect(html).toContain("only one month of data");
        expect(html).toContain("Regulation M-C · October 2026");
    });

    it("labels only the first month, the last month and the peak of a long series", () => {
        const html = render(<UsageTrend data={USAGE_TREND_LONG_FIXTURE} />);
        expect(html.match(/class="point"/g)?.length).toBe(12);
        expect(pointLabels(html)).toEqual([
            ["37.5%", "Peak · #3"],
            ["31.8%", "#8"],
            ["22.4%", "#18"],
        ]);
        expect(html).toContain("Labelled: the first month, the last month and the peak");
    });

    it("draws 36 months without labelling more than the three that matter", () => {
        const values = Array.from({ length: 36 }, (_, i) => 20 + 10 * Math.sin(i / 4) + i / 6);
        const html = render(
            <UsageTrend data={syntheticTrend(values, "2024-01")} initialWidth={420} />,
        );
        expect(html.match(/class="point"/g)?.length).toBe(36);
        expect(pointLabels(html).length).toBeLessThanOrEqual(3);
        expect(html).not.toContain("NaN");
        expect(html.match(/<tbody>.*<\/tbody>/s)?.[0].match(/<tr/g)?.length).toBe(36);
    });

    it("labels the peak once when it is also the last month", () => {
        const rising = syntheticTrend([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21], "2026-01");
        expect(pointLabels(render(<UsageTrend data={rising} />))).toEqual([
            ["21.0%", "Peak · #19"],
            ["10.0%", "#30"],
        ]);
    });

    it("keeps the peak's label when a neighbouring label would collide with it", () => {
        // The peak is the second-to-last month and barely above the last.
        const values = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 20.9];
        const labels = pointLabels(render(<UsageTrend data={syntheticTrend(values, "2026-01")} />));
        expect(labels[0]).toEqual(["21.0%", "Peak · #19"]);
        expect(labels.length).toBeLessThanOrEqual(3);
    });

    it("leaves a gap for a month with no data and says so", () => {
        const gapped = {
            ...USAGE_TREND_REGMA_FIXTURE,
            points: [USAGE_TREND_REGMA_FIXTURE.points[0], USAGE_TREND_REGMA_FIXTURE.points[2]],
        };
        const html = render(<UsageTrend data={gapped} />);
        expect(html).toContain('class="line gap"');
        expect(html).toContain("No usage was recorded for 1 of these 3 months");
        // The missing month keeps its place on the axis.
        expect(html).toContain(">May<");
        expect(render(<UsageTrend data={USAGE_TREND_REGMA_FIXTURE} />)).not.toContain("line gap");
    });

    it("gives every month's exact numbers in a table", () => {
        const html = render(<UsageTrend data={USAGE_TREND_REGMA_FIXTURE} />);
        const rows = [
            ...html.matchAll(
                /<tr><th scope="row">(.*?)<\/th><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/g,
            ),
        ];
        expect(
            rows.map((row) => row.slice(1, 4).map((cell) => cell.replace(/<[^>]+>/g, ""))),
        ).toEqual([
            ["April 2026 (peak)", "36.83%", "#3"],
            ["May 2026", "25.11%", "#6"],
            ["June 2026", "35.03%", "#4"],
        ]);
        expect(html).toContain("<summary>Data table (3 months)</summary>");
    });

    it("renders a hostile Pokémon or regulation name as text, never as markup", () => {
        const hostile = "<img src=x onerror=alert(1)>";
        for (const fixture of [USAGE_TREND_FIXTURE, USAGE_TREND_ONE_FIXTURE]) {
            const html = render(
                <UsageTrend
                    data={{ ...fixture, pokemon: hostile, formatName: "<script>alert(2)</script>" }}
                />,
            );
            expect(html).not.toContain("<img");
            expect(html).not.toContain("<script>");
            expect(html).toContain("&lt;img src=x onerror=alert(1)>");
            expect(html).toContain("&lt;script>alert(2)&lt;/script>");
        }
        // The name is also in the chart's aria-label, where quotes matter.
        const quoted = render(
            <UsageTrend data={{ ...USAGE_TREND_FIXTURE, pokemon: '"><script>x</script>' }} />,
        );
        expect(quoted).not.toContain("<script>");
        expect(quoted).toMatch(/aria-label="&quot;>&lt;script>/);
    });
});
