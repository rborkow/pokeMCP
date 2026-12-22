/**
 * One Pokémon's monthly usage as a hand-drawn SVG line chart, with the rank
 * beside each labelled point and the same numbers in a table.
 *
 * A Champions regulation runs for two or three months, so the usual series is
 * two or three points and one point happens. Short series label every point
 * on the chart; long ones label only the first month, the last month and the
 * peak, and leave the rest to the table. One point is a stat, not a chart.
 *
 * The y-axis starts at 0 so a small change doesn't look like a large one.
 * Rising usage is neither good nor bad, so the line has one neutral colour
 * and the direction is said in the headline.
 *
 * Everything renders through Preact text nodes: the Pokémon and regulation
 * names come from the tool result and are never written as HTML.
 */
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { TrendPoint, UsageTrendData } from "./types.js";

const MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

/**
 * Months are read from the "YYYY-MM" string itself, never through Date:
 * `new Date("2026-10")` is UTC midnight and prints as September in the
 * Americas.
 */
const monthIndex = (month: string) =>
    Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const yearOf = (index: number) => Math.floor(index / 12);
const monthName = (index: number, withYear: boolean) =>
    withYear ? `${MONTHS[index % 12]} ${yearOf(index)}` : MONTHS[index % 12];

/** "December 14, 2026" for a weekly snapshot's date, read from the string like the months. */
const weekName = (date: string, withYear = true) => {
    const day = `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
    return withYear ? `${day}, ${date.slice(0, 4)}` : day;
};
const weeks = (count: number) => `${count} ${count === 1 ? "week" : "weeks"}`;

/**
 * One decimal, except that a usage above zero never reads as "0.0%": the tool
 * rounds to two decimals, so small shares get both.
 */
function percent(value: number): string {
    if (value <= 0 || value >= 0.05) return `${value.toFixed(1)}%`;
    return value < 0.005 ? "<0.01%" : `${value.toFixed(2)}%`;
}
/** Two decimals for the table and hover, the tool's own precision, with the same floor. */
function exactPercent(value: number): string {
    return value > 0 && value < 0.005 ? "<0.01%" : `${value.toFixed(2)}%`;
}
const rankLabel = (rank: number) => `#${rank}`;

interface Summary {
    first: TrendPoint;
    last: TrendPoint;
    peakIndex: number;
    /**
     * The range the tool reports (`from` to `to`) as month indexes, widened to
     * the points if they somehow fall outside it. The points may not reach
     * either end: the tool returns only the months that have usage.
     */
    start: number;
    end: number;
    /** Whether month names need their year to be unambiguous. */
    withYear: boolean;
}

function summarise(data: UsageTrendData): Summary {
    const { points } = data;
    const first = points[0];
    const last = points[points.length - 1];
    let peakIndex = points.findIndex((p) => p.month === data.peak.month);
    if (peakIndex < 0) {
        peakIndex = points.reduce(
            (best, p, i) => (p.usagePercent > points[best].usagePercent ? i : best),
            0,
        );
    }
    const start = Math.min(monthIndex(data.from), monthIndex(first.month));
    const end = Math.max(monthIndex(data.to), monthIndex(last.month));
    return { first, last, peakIndex, start, end, withYear: yearOf(start) !== yearOf(end) };
}

/**
 * "up 1.2 points since September". The direction comes from the figure as the
 * tool rounds it (two decimals), and a change too small for one decimal is
 * given with two, so "up 0.0 points" can't appear and 0.01% to 0.02% isn't
 * called unchanged.
 */
function changePhrase(summary: Summary): string {
    const { first, last, withYear } = summary;
    const change = Math.round((last.usagePercent - first.usagePercent) * 100) / 100;
    const since = `since ${monthName(monthIndex(first.month), withYear)}`;
    if (change === 0) return `unchanged ${since}`;
    const size = Math.abs(change);
    return `${change > 0 ? "up" : "down"} ${size.toFixed(size < 0.05 ? 2 : 1)} points ${since}`;
}

export function headline(data: UsageTrendData): string {
    if (data.metric === "rank") {
        const first = data.points[0];
        const last = data.points[data.points.length - 1];
        const delta = first.rank - last.rank;
        const now = `${data.pokemon}: rank ${last.rank} in the week of ${weekName(last.month, false)}`;
        if (data.points.length === 1) return now;
        const since = weekName(first.month, first.month.slice(0, 4) !== last.month.slice(0, 4));
        if (delta === 0) return `${now}, unchanged since ${since}`;
        const abs = Math.abs(delta);
        const dir = delta > 0 ? "up" : "down";
        return `${now}, ${dir} ${abs} ${abs === 1 ? "place" : "places"} since ${since}`;
    }
    const summary = summarise(data);
    const { last, withYear } = summary;
    const now = `${data.pokemon}: ${percent(last.usagePercent)} of teams in ${monthName(monthIndex(last.month), withYear)}`;
    const rank = `rank ${last.rank}`;
    return data.points.length === 1
        ? `${now}, ${rank}`
        : `${now}, ${changePhrase(summary)}, ${rank}`;
}

/** "September to October 2026", "November 2025 to October 2026" or "October 2026". */
function rangeText({ start, end, withYear }: Summary): string {
    if (start === end) return monthName(end, true);
    return `${monthName(start, withYear)} to ${monthName(end, true)}`;
}

/** How many missing months are still worth naming one by one. */
const NAMED_MONTHS = 3;

/**
 * Says which months of the range have no point, or null when every month has
 * one: "No usage was recorded for September or November 2026."
 */
function missingNote(points: TrendPoint[], summary: Summary): string | null {
    const { start, end, withYear } = summary;
    const span = end - start + 1;
    const missing = span - points.length;
    if (missing <= 0) return null;
    const recorded = new Set(points.map((p) => monthIndex(p.month)));
    const inside =
        monthIndex(summary.last.month) - monthIndex(summary.first.month) + 1 > points.length;
    const bridge = inside && points.length > 1 ? " The dashed line bridges the gap." : "";
    if (missing > NAMED_MONTHS) {
        return `No usage was recorded for ${missing} of the ${span} months in this range.${bridge}`;
    }
    const names: string[] = [];
    for (let index = start; index <= end; index++) {
        if (!recorded.has(index)) names.push(monthName(index, withYear));
    }
    // One year for the whole range: say it once, after the last month.
    if (!withYear) names[names.length - 1] += ` ${yearOf(end)}`;
    const list =
        names.length === 1
            ? names[0]
            : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
    return `No usage was recorded for ${list}.${bridge}`;
}

// --- chart geometry ---

const HEIGHT = 220;
const MARGIN = { top: 46, right: 12, bottom: 26 };
/** Room for the y-axis labels: "40%" needs less than "0.025%". */
const LEFT = 40;
const LEFT_SMALL_VALUES = 54;
const PLOT_BOTTOM = HEIGHT - MARGIN.bottom;
/** Horizontal room a point needs for every point to carry its own label. */
const LABEL_BAND = 72;
const LABEL_HALF_WIDTH = 34;
/** Least room between x-axis labels; more when some of them carry a year. */
const TICK_SPACING = 56;
const TICK_SPACING_WITH_YEARS = 68;

/** The tool rounds usage to two decimals, so no axis needs finer steps than this allows. */
const MIN_AXIS_TOP = 0.04;
const MAX_DIVISIONS = 5;

/**
 * A y-axis from 0 to a round number at or above the highest value, in at most
 * five steps. The step is the smallest of 1, 2, 2.5 or 5 times a power of ten
 * that fits, so the number of ticks is bounded whatever the value, and
 * `decimals` is what the labels need to tell the ticks apart.
 */
export function axisScale(max: number): { ticks: number[]; top: number; decimals: number } {
    const target = Math.max(Number.isFinite(max) ? max : 0, MIN_AXIS_TOP);
    for (let exponent = -2; exponent <= 15; exponent++) {
        for (const mantissa of [1, 2, 2.5, 5]) {
            const step = mantissa * 10 ** exponent;
            const divisions = Math.ceil(target / step - 1e-9);
            if (divisions > MAX_DIVISIONS) continue;
            const decimals = Math.max(0, -exponent + (mantissa === 2.5 ? 1 : 0));
            const ticks = Array.from({ length: divisions + 1 }, (_, i) =>
                Number((i * step).toFixed(decimals)),
            );
            return { ticks, top: ticks[divisions], decimals };
        }
    }
    return { ticks: [0, target], top: target, decimals: 0 };
}

interface PlacedPoint extends TrendPoint {
    x: number;
    y: number;
}
interface PointLabel {
    index: number;
    x: number;
    /** Baseline of the value line; the rank line sits 14px below it. */
    y: number;
}
interface Box {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
}

function layoutChart(points: TrendPoint[], summary: Summary, width: number) {
    const { peakIndex, start, end } = summary;
    const scale = axisScale(points.reduce((max, p) => Math.max(max, p.usagePercent), 0));
    const { top } = scale;
    const left = scale.decimals >= 2 ? LEFT_SMALL_VALUES : LEFT;
    const plotWidth = Math.max(width - left - MARGIN.right, 80);
    const plotRight = left + plotWidth;
    // The axis covers the whole reported range, so a month with no usage at
    // either end still has its place and its label.
    const slots = end - start + 1;
    const band = plotWidth / slots;
    const yOf = (value: number) => MARGIN.top + (PLOT_BOTTOM - MARGIN.top) * (1 - value / top);

    // Points sit at the centre of their calendar month's band, so a month with
    // no data leaves a gap instead of pulling its neighbours together.
    const placed: PlacedPoint[] = points.map((p) => ({
        ...p,
        x: left + (monthIndex(p.month) - start + 0.5) * band,
        y: yOf(p.usagePercent),
    }));

    const yTicks = scale.ticks.map((value) => ({
        value,
        y: yOf(value),
        text: `${value.toFixed(scale.decimals)}%`,
    }));

    const crossesYear = yearOf(start) !== yearOf(start + slots - 1);
    const spacing = crossesYear ? TICK_SPACING_WITH_YEARS : TICK_SPACING;
    const every = Math.ceil(slots / Math.max(1, Math.floor(plotWidth / spacing)));
    const xTicks: { x: number; text: string }[] = [];
    let shownYear: number | null = null;
    for (let slot = (slots - 1) % every; slot < slots; slot += every) {
        const index = start + slot;
        const text = MONTHS[index % 12].slice(0, 3);
        xTicks.push({
            x: left + (slot + 0.5) * band,
            text: yearOf(index) === shownYear ? text : `${text} ${yearOf(index)}`,
        });
        shownYear = yearOf(index);
    }

    // Runs of consecutive months are joined by a solid line; a dashed line
    // bridges a month with no data.
    const runs: PlacedPoint[][] = [];
    for (const [i, p] of placed.entries()) {
        const adjacent = i > 0 && monthIndex(p.month) - monthIndex(points[i - 1].month) === 1;
        if (adjacent) runs[runs.length - 1].push(p);
        else runs.push([p]);
    }

    const labelAll = band >= LABEL_BAND;
    const wanted = labelAll
        ? [peakIndex, ...placed.map((_, i) => i).filter((i) => i !== peakIndex)]
        : [...new Set([peakIndex, placed.length - 1, 0])];
    const boxes: Box[] = [];
    const labels: PointLabel[] = [];
    for (const index of wanted) {
        const p = placed[index];
        const x = Math.min(
            Math.max(p.x, left + LABEL_HALF_WIDTH - 6),
            plotRight - LABEL_HALF_WIDTH + 6,
        );
        const sides = {
            above: {
                x0: x - LABEL_HALF_WIDTH,
                x1: x + LABEL_HALF_WIDTH,
                y0: p.y - 40,
                y1: p.y - 8,
            },
            below: {
                x0: x - LABEL_HALF_WIDTH,
                x1: x + LABEL_HALF_WIDTH,
                y0: p.y + 8,
                y1: p.y + 40,
            },
        };
        // A label above the bottom of a dip would sit across the line on both
        // sides of it, so a dip is labelled underneath when there is room.
        const neighbours = [placed[index - 1], placed[index + 1]].filter(Boolean);
        const isDip = neighbours.length > 0 && neighbours.every((n) => n.y < p.y - 8);
        const fitsBelow = sides.below.y1 <= PLOT_BOTTOM;
        const order: ("above" | "below")[] = isDip && fitsBelow ? ["below", "above"] : ["above"];
        if (!isDip && fitsBelow) order.push("below");
        const free = order.find((side) => !boxes.some((box) => overlaps(box, sides[side])));
        // With room for every label none is dropped; otherwise a label that
        // would collide with a more important one is left to the table.
        const side = free ?? (labelAll ? order[0] : null);
        if (!side) continue;
        boxes.push(sides[side]);
        labels.push({ index, x, y: side === "above" ? p.y - 26 : p.y + 22 });
    }

    return { width, left, plotRight, placed, yTicks, xTicks, runs, labels, labelAll, band };
}

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

const linePath = (run: PlacedPoint[]) =>
    run.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
const areaPath = (run: PlacedPoint[]) =>
    `M${run[0].x.toFixed(1)} ${PLOT_BOTTOM} ${linePath(run).replace("M", "L")} L${run[run.length - 1].x.toFixed(1)} ${PLOT_BOTTOM} Z`;

// --- components ---

function Chart({
    data,
    summary,
    initialWidth,
}: {
    data: UsageTrendData;
    summary: Summary;
    initialWidth: number;
}) {
    // Drawn at the container's real pixel width rather than scaled through a
    // viewBox, so labels stay 12px in a narrow column. The height is fixed, so
    // measuring can't feed a host's auto-resize.
    const wrap = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(initialWidth);
    const [active, setActive] = useState<number | null>(null);
    useLayoutEffect(() => {
        const element = wrap.current;
        if (!element) return;
        const measure = () => {
            const measured = Math.round(element.clientWidth);
            if (measured > 0) setWidth(measured);
        };
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const { peakIndex } = summary;
    const chart = layoutChart(data.points, summary, width);
    const { placed } = chart;
    const peak = placed[peakIndex];
    const hovered = active === null ? null : (placed[active] ?? null);
    const label =
        `${headline(data)}. Peak: ${percent(peak.usagePercent)} in ` +
        `${monthName(monthIndex(peak.month), true)}. The table below has every month.`;

    return (
        <figure class="trend-figure">
            <div class="trend-plot" ref={wrap}>
                <svg
                    class="trend-chart"
                    width={chart.width}
                    height={HEIGHT}
                    viewBox={`0 0 ${chart.width} ${HEIGHT}`}
                    role="img"
                    aria-label={label}
                    onPointerLeave={() => setActive(null)}
                >
                    {chart.yTicks.map((tick) => (
                        <g key={tick.value}>
                            <line
                                class={tick.value === 0 ? "axis" : "grid"}
                                x1={chart.left}
                                x2={chart.plotRight}
                                y1={tick.y}
                                y2={tick.y}
                            />
                            <text class="tick" x={chart.left - 6} y={tick.y + 4} text-anchor="end">
                                {tick.text}
                            </text>
                        </g>
                    ))}
                    {chart.xTicks.map((tick) => (
                        <text
                            key={tick.x}
                            class="tick"
                            x={tick.x}
                            y={PLOT_BOTTOM + 17}
                            text-anchor="middle"
                        >
                            {tick.text}
                        </text>
                    ))}

                    {chart.runs.map((run) =>
                        run.length > 1 ? (
                            <path key={run[0].month} class="area" d={areaPath(run)} />
                        ) : null,
                    )}
                    {chart.runs.slice(1).map((run, i) => {
                        const before = chart.runs[i][chart.runs[i].length - 1];
                        return (
                            <line
                                key={run[0].month}
                                class="line gap"
                                x1={before.x}
                                y1={before.y}
                                x2={run[0].x}
                                y2={run[0].y}
                            />
                        );
                    })}
                    {chart.runs.map((run) =>
                        run.length > 1 ? (
                            <path key={run[0].month} class="line" d={linePath(run)} />
                        ) : null,
                    )}

                    {hovered && (
                        <line
                            class="guide"
                            x1={hovered.x}
                            x2={hovered.x}
                            y1={MARGIN.top - 8}
                            y2={PLOT_BOTTOM}
                        />
                    )}
                    <circle class="peak-ring" cx={peak.x} cy={peak.y} r={8} />
                    {placed.map((p, i) => (
                        <circle
                            key={p.month}
                            class="point"
                            cx={p.x}
                            cy={p.y}
                            r={chart.labelAll || i === active ? 4.5 : chart.band < 24 ? 2.5 : 3.5}
                        />
                    ))}
                    {chart.labels.map(({ index, x, y }) => (
                        <g key={placed[index].month} class="point-label">
                            <text class="value" x={x} y={y} text-anchor="middle">
                                {percent(placed[index].usagePercent)}
                            </text>
                            <text class="rank" x={x} y={y + 14} text-anchor="middle">
                                {index === peakIndex ? "Peak · " : ""}
                                {rankLabel(placed[index].rank)}
                            </text>
                        </g>
                    ))}

                    {!chart.labelAll &&
                        placed.map((p, i) => {
                            const left = i === 0 ? chart.left : (placed[i - 1].x + p.x) / 2;
                            const right =
                                i === placed.length - 1
                                    ? chart.plotRight
                                    : (p.x + placed[i + 1].x) / 2;
                            return (
                                <rect
                                    key={p.month}
                                    class="hit"
                                    x={left}
                                    y={MARGIN.top - 8}
                                    width={right - left}
                                    height={PLOT_BOTTOM - MARGIN.top + 8}
                                    onPointerEnter={() => setActive(i)}
                                    onClick={() => setActive(i)}
                                />
                            );
                        })}
                </svg>
            </div>
            <figcaption class={chart.labelAll ? "trend-caption" : "trend-caption hoverable"}>
                {hovered
                    ? `${monthName(monthIndex(hovered.month), true)}: ${exactPercent(hovered.usagePercent)} of teams, rank ${hovered.rank}`
                    : chart.labelAll
                      ? "Each label is the share of teams that month, with the Pokémon's usage rank (#) under it."
                      : "Labelled: the first month, the last month and the peak, each with its usage rank (#). The table has every month."}
            </figcaption>
        </figure>
    );
}

function SingleMonth({ point, alone }: { point: TrendPoint; alone: boolean }) {
    return (
        <div class="trend-single">
            <dl class="trend-stats">
                <div>
                    <dt>Share of teams</dt>
                    <dd>{percent(point.usagePercent)}</dd>
                </div>
                <div>
                    <dt>Usage rank</dt>
                    <dd>{rankLabel(point.rank)}</dd>
                </div>
                <div>
                    <dt>Month</dt>
                    <dd>{monthName(monthIndex(point.month), true)}</dd>
                </div>
            </dl>
            <p class="trend-note">
                {alone
                    ? "There is only one month of data in this range, so there is no trend to draw."
                    : `Only ${MONTHS[monthIndex(point.month) % 12]} has recorded usage in this range, so there is no trend to draw.`}
            </p>
        </div>
    );
}

function DataTable({ points, peakIndex }: { points: TrendPoint[]; peakIndex: number }) {
    return (
        <details class="trend-table">
            <summary>Data table ({points.length} months)</summary>
            <table>
                <thead>
                    <tr>
                        <th scope="col">Month</th>
                        <th scope="col">Share of teams</th>
                        <th scope="col">Usage rank</th>
                    </tr>
                </thead>
                <tbody>
                    {points.map((p, i) => (
                        <tr key={p.month}>
                            <th scope="row">
                                {monthName(monthIndex(p.month), true)}
                                {i === peakIndex && <span class="peak-tag"> (peak)</span>}
                            </th>
                            <td>{exactPercent(p.usagePercent)}</td>
                            <td>{rankLabel(p.rank)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </details>
    );
}

function RankTrend({ data }: { data: UsageTrendData }) {
    const { points } = data;
    const regulation = data.formatName ?? data.format;
    const peakIndex = points.reduce((best, p, i) => (p.rank < points[best].rank ? i : best), 0);

    return (
        <div class="view usage-trend">
            <h1 class="view-title">{headline(data)}</h1>
            <p class="view-subtitle">
                {regulation && `${regulation} · `}
                {data.from === data.to
                    ? `Week of ${weekName(data.to)}`
                    : `${weekName(data.from)} to ${weekName(data.to)}, weekly`}
            </p>
            {points.length === 1 && (
                <p class="trend-note">
                    There is only one week of data in this range, so there is no trend to show yet.
                </p>
            )}
            <details class="trend-table" open>
                <summary>Weekly rank history ({weeks(points.length)})</summary>
                <table>
                    <thead>
                        <tr>
                            <th scope="col">Week</th>
                            <th scope="col">In-game rank</th>
                        </tr>
                    </thead>
                    <tbody>
                        {points.map((p, i) => (
                            <tr key={p.month}>
                                <th scope="row">
                                    {weekName(p.month)}
                                    {points.length > 1 && i === peakIndex && <span class="peak-tag"> (peak)</span>}
                                </th>
                                <td>{rankLabel(p.rank)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </details>
            <p class="trend-footnote">
                Rankings come from weekly Pokémon Champions in-game data via MunchStats (#1 is most
                used).
            </p>
        </div>
    );
}

export function UsageTrend({
    data,
    initialWidth = 640,
}: {
    data: UsageTrendData;
    initialWidth?: number;
}) {
    if (data.metric === "rank") return <RankTrend data={data} />;
    const summary = summarise(data);
    const { points } = data;
    const single = points.length === 1;
    const note = missingNote(points, summary);
    const regulation = data.formatName ?? data.format;

    return (
        <div class="view usage-trend">
            <h1 class="view-title">{headline(data)}</h1>
            <p class="view-subtitle">
                {regulation && `${regulation} · `}
                {rangeText(summary)}
            </p>

            {single ? (
                <SingleMonth point={points[0]} alone={summary.start === summary.end} />
            ) : (
                <Chart data={data} summary={summary} initialWidth={initialWidth} />
            )}
            {!single && note && <p class="trend-note">{note}</p>}
            {!single && <DataTable points={points} peakIndex={summary.peakIndex} />}

            <p class="trend-footnote">
                Usage is the share of ladder teams that include this Pokémon, not a win rate.
            </p>
        </div>
    );
}
