/**
 * Preview states for the usage trend: ?view=usage-trend (Regulation M-C, two
 * months), &fixture=regma (three months with a dip), &fixture=one (a single
 * month) and &fixture=long (twelve months). `one` and `long` are synthetic.
 */
import "./usage-trend.css";
import {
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
};

export function preview(params: URLSearchParams) {
    return <UsageTrend data={FIXTURES[params.get("fixture") ?? ""] ?? USAGE_TREND_FIXTURE} />;
}
