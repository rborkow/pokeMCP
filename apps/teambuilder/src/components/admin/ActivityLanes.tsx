"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { formatNumber } from "./format";
import { clientLabel } from "./labels";
import { type Range, rangeById } from "./ranges";
import { Section } from "./Section";
import { axisTicks, buildSeries, columnLabel, type Point } from "./series";
import { change, failureRate, sum } from "./totals";
import type { ActivityData } from "./types";
import type { FetchState } from "./useAdminData";

// Series colors live in globals.css (--viz-series-*), stepped separately for
// the dark card and for print. Both pairs pass the dataviz palette validator:
// colorblind separation ΔE ≥ 24 and ≥ 3:1 contrast against the background.
const ANSWERED = "var(--viz-series-1)";
const FAILED = "var(--viz-series-2)";

const COLUMNS =
    "grid w-full items-end gap-x-3 grid-cols-[5.5rem_3.5rem_1fr] sm:grid-cols-[8rem_7rem_3.25rem_1fr_3rem]";

interface LanesProps {
    state: FetchState<ActivityData>;
    client: string | null;
    onSelect: (client: string | null) => void;
}

/** One row per assistant over a shared time axis. Selecting a row narrows the page to it. */
export function ActivityLanes({ state, client, onSelect }: LanesProps) {
    const [showTable, setShowTable] = useState(false);
    const { data, updatedAt } = state;
    const range = rangeById(data?.range ?? "24h");
    const now = updatedAt ?? 0;

    const lanes = [...new Set((data?.totals ?? []).map((row) => row.client))]
        .map((name) => ({ name, calls: data ? sum(data.totals, "calls", "current", name) : 0 }))
        .filter((lane) => lane.calls > 0 || lane.name === client)
        .sort((a, b) => b.calls - a.calls);
    const everyone = data ? buildSeries(data.buckets, range, now) : [];
    const ticks = axisTicks(everyone, range);

    return (
        <Section
            title="Who is using it"
            intro="Select an assistant to narrow the figures, tools and failures to it."
            state={state}
            empty={lanes.length === 0 && "No tool calls in this range."}
        >
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <ul className="flex flex-wrap gap-x-4" aria-label="Legend">
                    <Key color={ANSWERED}>Answered</Key>
                    <Key color={FAILED}>Failed</Key>
                </ul>
                <button
                    type="button"
                    aria-pressed={showTable}
                    onClick={() => setShowTable((shown) => !shown)}
                    className="rounded-md border border-border px-2.5 py-1 font-medium transition-colors hover:text-foreground"
                >
                    {showTable ? "Show chart" : "Show table"}
                </button>
            </div>
            {showTable && data ? (
                <LanesTable data={data} range={range} now={now} lanes={lanes.map((l) => l.name)} />
            ) : (
                <>
                    <div className={cn(COLUMNS, "py-1.5 text-xs text-muted-foreground")}>
                        <span />
                        <span className="text-right">Calls</span>
                        <span className="hidden text-right sm:block">Failed</span>
                        <span>Every {range.every}, each row on its own scale</span>
                        <span className="hidden text-right sm:block">Peak</span>
                    </div>
                    {data && (
                        <>
                            <Lane
                                label="Everyone"
                                data={data}
                                points={everyone}
                                range={range}
                                pressed={client === null}
                                onClick={() => onSelect(null)}
                                tall
                            />
                            {lanes.map(({ name }) => (
                                <Lane
                                    key={name}
                                    label={clientLabel(name)}
                                    client={name}
                                    data={data}
                                    points={buildSeries(data.buckets, range, now, name)}
                                    range={range}
                                    pressed={client === name}
                                    onClick={() => onSelect(client === name ? null : name)}
                                />
                            ))}
                        </>
                    )}
                    <div className={cn(COLUMNS, "border-t border-border")} aria-hidden>
                        <div className="relative col-start-3 h-5 text-xs text-muted-foreground sm:col-start-4">
                            {ticks.map((tick, i) => (
                                <span
                                    key={tick.at}
                                    className={cn(
                                        "absolute top-1 whitespace-nowrap",
                                        i % 2 === 1 && "hidden sm:inline",
                                    )}
                                    style={{ left: `${tick.at * 100}%` }}
                                >
                                    {tick.text}
                                </span>
                            ))}
                        </div>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">
                        The faded last column is still filling.
                    </p>
                </>
            )}
        </Section>
    );
}

function Key({ color, children }: { color: string; children: string }) {
    return (
        <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-xs" style={{ background: color }} />
            {children}
        </li>
    );
}

interface LaneProps {
    label: string;
    client?: string;
    data: ActivityData;
    points: Point[];
    range: Range;
    pressed: boolean;
    onClick: () => void;
    tall?: boolean;
}

function Lane({ label, client, data, points, range, pressed, onClick, tall }: LaneProps) {
    const calls = sum(data.totals, "calls", "current", client);
    const failed = sum(data.totals, "failed", "current", client);
    const versus = data.comparable
        ? change(calls, sum(data.totals, "calls", "previous", client))
        : null;
    const peak = Math.max(0, ...points.map((point) => point.calls));
    return (
        <button
            type="button"
            aria-pressed={pressed}
            aria-label={`${label}: ${formatNumber(calls)} calls, ${failureRate(failed, calls)} failed, peak ${formatNumber(peak)}`}
            onClick={onClick}
            className={cn(
                COLUMNS,
                "border-t border-border py-2 text-left text-sm transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring",
                pressed && "bg-muted",
            )}
        >
            <span className={cn("pl-1.5", pressed && "font-semibold")}>{label}</span>
            <span className="text-right whitespace-nowrap tabular-nums">
                {formatNumber(calls)}
                {versus && (
                    <span className="ml-1.5 hidden text-muted-foreground sm:inline">{versus}</span>
                )}
            </span>
            <span className="hidden text-right tabular-nums sm:block">
                {failureRate(failed, calls)}
            </span>
            <Columns points={points} peak={peak} range={range} height={tall ? 64 : 34} />
            <span className="hidden pr-1.5 text-right text-muted-foreground tabular-nums sm:block">
                {formatNumber(peak)}
            </span>
        </button>
    );
}

interface ColumnsProps {
    points: Point[];
    peak: number;
    range: Range;
    height: number;
}

function Columns({ points, peak, range, height }: ColumnsProps) {
    const [active, setActive] = useState<number | null>(null);
    const point = active === null ? null : points[active];
    // At least 2px, so one call or one failure still shows.
    const tall = (value: number) => (value ? Math.max(2, (value / peak) * (height - 3)) : 0);
    return (
        <span
            className="relative flex items-end gap-px sm:gap-0.5"
            style={{ height }}
            onPointerLeave={() => setActive(null)}
        >
            {points.map((p, i) => (
                <span
                    key={p.time}
                    onPointerEnter={() => setActive(i)}
                    className={cn(
                        "flex h-full flex-1 flex-col justify-end gap-px",
                        active === i && "bg-muted-foreground/20",
                        i === points.length - 1 && "opacity-50",
                    )}
                >
                    {p.failed > 0 && (
                        <span
                            className="rounded-t-xs"
                            style={{ height: tall(p.failed), background: FAILED }}
                        />
                    )}
                    {p.calls > p.failed && (
                        <span
                            className="rounded-t-xs"
                            style={{ height: tall(p.calls - p.failed), background: ANSWERED }}
                        />
                    )}
                </span>
            ))}
            {point && active !== null && (
                <span
                    className={cn(
                        "pointer-events-none absolute bottom-full z-10 mb-1 rounded-lg border border-border bg-popover px-3 py-2 text-xs font-normal whitespace-nowrap text-popover-foreground shadow-md",
                        active > points.length / 2 ? "right-0" : "left-0",
                    )}
                >
                    <span className="block text-muted-foreground">
                        {columnLabel(point.time, range)}
                    </span>
                    <span className="block tabular-nums">
                        {formatNumber(point.calls)} calls, {formatNumber(point.failed)} failed
                    </span>
                </span>
            )}
        </span>
    );
}

interface LanesTableProps {
    data: ActivityData;
    range: Range;
    now: number;
    lanes: string[];
}

function LanesTable({ data, range, now, lanes }: LanesTableProps) {
    const everyone = buildSeries(data.buckets, range, now);
    const series = lanes.map((name) => buildSeries(data.buckets, range, now, name));
    return (
        <div className="max-h-96 overflow-auto">
            <table className="w-full text-sm">
                <thead className="sticky top-0 bg-background text-xs text-muted-foreground">
                    <tr className="text-right">
                        <th className="py-2 text-left font-medium">From</th>
                        <th className="py-2 pl-3 font-medium">Everyone</th>
                        <th className="py-2 pl-3 font-medium">Failed</th>
                        {lanes.map((name) => (
                            <th key={name} className="py-2 pl-3 font-medium">
                                {clientLabel(name)}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {everyone
                        .map((point, i) => (
                            <tr
                                key={point.time}
                                className="border-t border-border text-right tabular-nums"
                            >
                                <td className="py-1.5 text-left whitespace-nowrap">
                                    {columnLabel(point.time, range)}
                                </td>
                                <td className="py-1.5 pl-3">{formatNumber(point.calls)}</td>
                                <td className="py-1.5 pl-3">{formatNumber(point.failed)}</td>
                                {series.map((points, lane) => (
                                    <td key={lanes[lane]} className="py-1.5 pl-3">
                                        {formatNumber(points[i].calls)}
                                    </td>
                                ))}
                            </tr>
                        ))
                        .reverse()}
                </tbody>
            </table>
        </div>
    );
}
