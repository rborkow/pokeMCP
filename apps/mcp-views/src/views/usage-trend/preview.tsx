/**
 * Preview states for the usage trend: ?view=usage-trend (Regulation M-C, two
 * months), &fixture=regma (three months with a dip), &fixture=one (a single
 * month), &fixture=long (twelve months), &fixture=ends (no usage in the first
 * and last month of the range) and &fixture=tiny (usage of a few hundredths of
 * a percent). Everything but the first two is synthetic.
 */
import "./usage-trend.css";
import {
    syntheticTrend,
    USAGE_TREND_FIXTURE,
    USAGE_TREND_LONG_FIXTURE,
    USAGE_TREND_ONE_FIXTURE,
    USAGE_TREND_REGMA_FIXTURE,
} from "./fixture.js";
import type { UsageTrendData } from "./types.js";
import { UsageTrend } from "./UsageTrend.js";

const FIXTURES: Record<string, UsageTrendData> = {
    regma: USAGE_TREND_REGMA_FIXTURE,
    one: USAGE_TREND_ONE_FIXTURE,
    long: USAGE_TREND_LONG_FIXTURE,
    ends: { ...USAGE_TREND_FIXTURE, from: "2026-08", to: "2026-11" },
    tiny: { ...syntheticTrend([0.01, 0.03, 0.02], "2026-08"), pokemon: "Luvdisc" },
};

export function preview(params: URLSearchParams) {
    return <UsageTrend data={FIXTURES[params.get("fixture") ?? ""] ?? USAGE_TREND_FIXTURE} />;
}
