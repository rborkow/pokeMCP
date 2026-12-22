"use client";

import { cn } from "@/lib/utils";
import { formatMs, formatNumber, toNumber } from "./format";
import { Section } from "./Section";
import type { PerformanceData } from "./types";
import type { FetchState } from "./useAdminData";

const KIND_LABELS: Record<string, string> = {
    initialize: "Connect (initialize)",
    "tools/list": "List tools",
    "tools/call": "Call a tool",
    "resources/list": "List views",
    "resources/read": "Load a view",
    "server/discover": "Discover (2026 protocol)",
    notification: "Notification",
    ping: "Ping",
    batch: "Batch",
    other: "Other method",
    invalid: "Not valid JSON",
    http_get: "GET (not supported)",
    http_delete: "DELETE (not supported)",
    http_head: "HEAD (not supported)",
    http_put: "PUT (not supported)",
    http_patch: "PATCH (not supported)",
    rate_limited: "Turned away by rate limit",
};

/** A wait, or a dash for kinds of request that read no stored data. */
const waitOf = (row: PerformanceData["requests"][number], ms: unknown) =>
    toNumber(row.p95_ms ?? row.avg_ms) > 0 ? formatMs(ms) : "–";

/** Every request to the endpoint by kind, with failures and data wait. */
export function PerformancePanel({ state }: { state: FetchState<PerformanceData> }) {
    const data = state.data;
    const requests = data?.requests ?? [];
    const percentiles = requests.some((row) => row.p95_ms !== undefined);
    return (
        <Section
            title="Requests"
            intro="Everything sent to the connector, from all clients."
            state={state}
            empty={requests.length === 0 && "No requests in this range."}
        >
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="text-right text-xs text-muted-foreground">
                        <tr>
                            <th className="pb-1.5 text-left font-normal">Kind</th>
                            <th className="pb-1.5 pl-3 font-normal">Count</th>
                            <th className="pb-1.5 pl-3 font-normal">Rejected or failed</th>
                            <th className="pb-1.5 pl-3 font-normal">
                                {percentiles ? "Typical data wait" : "Average data wait"}
                            </th>
                            {percentiles && (
                                <th className="pb-1.5 pl-3 font-normal">Slowest 5%</th>
                            )}
                        </tr>
                    </thead>
                    <tbody>
                        {requests.map((row) => (
                            <tr
                                key={row.kind}
                                className="border-t border-border text-right tabular-nums"
                            >
                                <td className="py-1.5 text-left">
                                    {KIND_LABELS[row.kind] ?? row.kind}
                                </td>
                                <td className="py-1.5 pl-3">{formatNumber(row.requests)}</td>
                                <td
                                    className={cn(
                                        "py-1.5 pl-3",
                                        toNumber(row.errors) === 0 && "text-muted-foreground",
                                    )}
                                >
                                    {formatNumber(row.errors)}
                                </td>
                                <td className="py-1.5 pl-3">
                                    {waitOf(row, percentiles ? row.p50_ms : row.avg_ms)}
                                </td>
                                {percentiles && (
                                    <td className="py-1.5 pl-3 text-muted-foreground">
                                        {waitOf(row, row.p95_ms)}
                                    </td>
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {(data?.statuses.length ?? 0) > 0 && (
                <p className="mt-3 text-xs text-muted-foreground">
                    By HTTP status:{" "}
                    {data?.statuses
                        .map((row) => `${row.status} × ${formatNumber(row.requests)}`)
                        .join(", ")}
                </p>
            )}
            {data?.percentilesError && (
                <p className="mt-1 text-xs text-muted-foreground">
                    Percentiles are unavailable, so averages are shown ({data.percentilesError}).
                </p>
            )}
        </Section>
    );
}
