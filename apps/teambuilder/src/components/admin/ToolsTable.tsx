"use client";

import { cn } from "@/lib/utils";
import { formatMs, formatNumber, toNumber } from "./format";
import { clientLabel, reasonLabel } from "./labels";
import { Section } from "./Section";
import { change, failsOften, failureRate, sum } from "./totals";
import type { ToolsData, WaitsData } from "./types";
import type { FetchState } from "./useAdminData";

const COLUMNS =
    "grid items-center gap-x-3 grid-cols-[1fr_3.5rem_4.5rem] sm:grid-cols-[12.5rem_1fr_3.5rem_4rem_4.5rem_4.5rem_4.5rem]";

interface ToolsProps {
    state: FetchState<ToolsData>;
    waits: WaitsData | null;
    comparable: boolean;
    client: string | null;
}

export function ToolsTable({ state, waits, comparable, client }: ToolsProps) {
    const data = state.data;
    const rows = data?.tools ?? [];
    // Answer times once the range has any, so one column never mixes the two.
    const answered = (waits?.answers?.tools.length ?? 0) > 0;
    const times = answered ? waits?.answers?.tools : waits?.tools;
    const tools = [...new Set(rows.map((row) => row.tool))]
        .map((tool) => {
            const own = rows.filter((row) => row.tool === tool);
            return {
                tool,
                calls: sum(own, "calls", "current", client),
                failed: sum(own, "failed", "current", client),
                before: sum(own, "calls", "previous", client),
                wait: times?.find((row) => row.tool === tool),
            };
        })
        .filter((tool) => tool.calls > 0)
        .sort((a, b) => b.calls - a.calls);
    const most = tools[0]?.calls ?? 1;

    return (
        <Section
            title="Tools"
            intro={
                "Open a tool to see why its calls failed. " +
                (answered
                    ? "Time to answer covers reading data and computing, but not starting a server or the network in between, so assistants see more."
                    : "Data wait is time spent reading stored data; computing time isn't recorded.")
            }
            state={state}
            empty={tools.length === 0 && "No tool calls in this range."}
        >
            <div className={cn(COLUMNS, "pb-1.5 text-right text-xs text-muted-foreground")}>
                <span className="text-left">Tool</span>
                <span className="hidden sm:block" />
                <span>Calls</span>
                <span className="hidden sm:block">Change</span>
                <span>Failed</span>
                <span className="hidden sm:block">{answered ? "Typical time to answer" : "Typical data wait"}</span>
                <span className="hidden sm:block">Slowest 5%</span>
            </div>
            {tools.map((tool) => {
                const often = failsOften(tool.failed, tool.calls);
                // No data wait at the 95th percentile means the tool reads no stored data.
                const waited = tool.wait && toNumber(tool.wait.p95_ms) > 0;
                return (
                    <details key={tool.tool} className="border-t border-border text-sm">
                        <summary
                            className={cn(
                                COLUMNS,
                                "cursor-pointer list-none py-1.5 text-right tabular-nums transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden",
                            )}
                        >
                            <span className="truncate text-left">{tool.tool || "Unknown tool"}</span>
                            <span className="hidden sm:block" aria-hidden>
                                <span
                                    className="block h-2 rounded-r-sm bg-(--viz-series-1)"
                                    style={{ width: `${Math.max(0.6, (tool.calls / most) * 100)}%` }}
                                />
                            </span>
                            <span>{formatNumber(tool.calls)}</span>
                            <span className="hidden text-muted-foreground sm:block">
                                {(comparable && change(tool.calls, tool.before)) || "–"}
                            </span>
                            <span className={cn(often && "font-semibold")}>
                                {often && (
                                    <span
                                        role="img"
                                        aria-label="Fails often"
                                        className="mr-1 font-bold text-(--viz-series-2)"
                                    >
                                        !
                                    </span>
                                )}
                                {failureRate(tool.failed, tool.calls)}
                            </span>
                            <span className="hidden text-muted-foreground sm:block">
                                {waited ? formatMs(tool.wait?.p50_ms) : "–"}
                            </span>
                            <span className="hidden text-muted-foreground sm:block">
                                {waited ? formatMs(tool.wait?.p95_ms) : "–"}
                            </span>
                        </summary>
                        <Reasons data={data} tool={tool.tool} client={client} />
                    </details>
                );
            })}
        </Section>
    );
}

interface ReasonsProps {
    data: ToolsData | null;
    tool: string;
    client: string | null;
}

function Reasons({ data, tool, client }: ReasonsProps) {
    const reasons = groupFailures(data, client, tool);
    if (!reasons.length) {
        return <p className="pb-3 pl-4 text-muted-foreground">No failed calls.</p>;
    }
    return (
        <ul className="mb-3 ml-0.5 border-l-2 border-(--viz-series-2) pl-3.5">
            {reasons.map((reason) => (
                <li
                    key={reason.reason}
                    className="grid grid-cols-[1fr_2.5rem] gap-x-3 py-0.5 sm:grid-cols-[17rem_2.5rem_1fr]"
                >
                    <span>{reasonLabel(reason.reason)}</span>
                    <span className="text-right tabular-nums">{formatNumber(reason.failures)}</span>
                    {client === null && (
                        <span className="col-span-2 text-muted-foreground sm:col-span-1">
                            {reason.clients
                                .map(([name, count]) => `${clientLabel(name)} ${formatNumber(count)}`)
                                .join(", ")}
                        </span>
                    )}
                </li>
            ))}
        </ul>
    );
}

/** Failures by reason, most common first, with the assistants that met each. */
function groupFailures(data: ToolsData | null, client: string | null, tool?: string) {
    const reasons = new Map<string, Map<string, number>>();
    for (const row of data?.failures ?? []) {
        if (tool !== undefined && row.tool !== tool) continue;
        if (client !== null && row.client !== client) continue;
        const clients = reasons.get(row.reason) ?? new Map<string, number>();
        clients.set(row.client, (clients.get(row.client) ?? 0) + toNumber(row.failures));
        reasons.set(row.reason, clients);
    }
    return [...reasons]
        .map(([reason, clients]) => ({
            reason,
            clients: [...clients].sort((a, b) => b[1] - a[1]),
            failures: [...clients.values()].reduce((total, count) => total + count, 0),
        }))
        .sort((a, b) => b.failures - a.failures);
}

export function FailureReasons({
    state,
    client,
}: {
    state: FetchState<ToolsData>;
    client: string | null;
}) {
    const reasons = groupFailures(state.data, client);
    const most = reasons[0]?.failures ?? 1;
    return (
        <Section
            title="Why calls failed"
            state={state}
            empty={reasons.length === 0 && "No failed calls in this range."}
        >
            <ul>
                {reasons.map((reason) => (
                    <li
                        key={reason.reason}
                        className="grid grid-cols-[1fr_4rem_2.5rem] items-center gap-x-3 border-t border-border py-1.5 text-sm sm:grid-cols-[17rem_1fr_3rem]"
                    >
                        <span>{reasonLabel(reason.reason)}</span>
                        <span aria-hidden>
                            <span
                                className="block h-2 rounded-r-sm bg-(--viz-series-2)"
                                style={{ width: `${Math.max(1, (reason.failures / most) * 100)}%` }}
                            />
                        </span>
                        <span className="text-right tabular-nums">
                            {formatNumber(reason.failures)}
                        </span>
                    </li>
                ))}
            </ul>
        </Section>
    );
}
