"use client";

import { formatMs, formatNumber } from "./format";
import { ASSISTANTS, clientLabel } from "./labels";
import { change, failureRate, sum } from "./totals";
import type { ActivityData, ClientsData, WaitsData } from "./types";

interface FiguresProps {
    activity: ActivityData | null;
    clients: ClientsData | null;
    waits: WaitsData | null;
    client: string | null;
}

/** The headline numbers, each beside the period before it. */
export function Figures({ activity, clients, waits, client }: FiguresProps) {
    const comparable = activity?.comparable ?? false;
    const versus = (text: string | null) => (comparable && text ? text : "");

    const calls = activity ? sum(activity.totals, "calls", "current", client) : 0;
    const failed = activity ? sum(activity.totals, "failed", "current", client) : 0;
    const callsBefore = activity ? sum(activity.totals, "calls", "previous", client) : 0;
    const failedBefore = activity ? sum(activity.totals, "failed", "previous", client) : 0;

    const connected = (period: "current" | "previous") =>
        (client ? [client] : ASSISTANTS).reduce(
            (total, name) =>
                total + (clients ? sum(clients.connections, "connections", period, name) : 0),
            0,
        );
    const connections = connected("current");

    // Cloudflare's timing covers computing too, but can't be narrowed to one assistant.
    const server = client ? undefined : waits?.server?.find((row) => row.period === "current");
    const times = server ? waits?.server : waits?.total;
    const wait = (period: "current" | "previous") =>
        times?.find((row) => row.period === period)?.p95_ms;
    const waitBefore =
        comparable && wait("previous") !== undefined
            ? `${formatMs(wait("previous"))} the period before`
            : null;

    const callsChange = change(calls, callsBefore);
    const connectionsChange = change(connections, connected("previous"));
    const figures = [
        {
            label: "Tool calls",
            value: activity && formatNumber(calls),
            note: versus(callsChange && `${callsChange} on the period before`),
        },
        {
            label: "Failed calls",
            value: activity && failureRate(failed, calls),
            note: versus(
                callsBefore ? `${failureRate(failedBefore, callsBefore)} the period before` : null,
            ),
        },
        {
            label: client ? `${clientLabel(client)} connections` : "Assistant connections",
            value: clients && formatNumber(connections),
            note: versus(connectionsChange && `${connectionsChange} on the period before`),
        },
        {
            label: server ? "Server time, slowest 5%" : "Data wait, slowest 5%",
            value: waits && formatMs(wait("current")),
            note: [
                server && "all requests",
                waitBefore,
                server && `computing, slowest 5%: ${formatMs(server.compute_p95_ms)}`,
            ]
                .filter(Boolean)
                .join("; "),
        },
    ];

    return (
        <dl className="grid grid-cols-2 gap-y-5 sm:grid-cols-4">
            {figures.map((figure) => (
                <div
                    key={figure.label}
                    className="border-border text-sm odd:pr-4 even:border-l even:pl-4 sm:border-l sm:px-4 sm:first:border-l-0 sm:first:pl-0"
                >
                    <dt className="text-muted-foreground">{figure.label}</dt>
                    <dd>
                        <span className="block text-[1.7rem] leading-tight font-semibold tracking-tight">
                            {figure.value ?? "…"}
                        </span>
                        <span className="text-muted-foreground">{figure.note}</span>
                    </dd>
                </div>
            ))}
        </dl>
    );
}
