"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { formatNumber, toNumber } from "./format";
import type { FreshnessData, PerformanceData, SourceStatus } from "./types";
import type { FetchState } from "./useAdminData";

interface Item {
    name: string;
    state: "ok" | "attention" | "waiting";
    text: string;
    detail?: string;
}

const day = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, { month: "long", day: "numeric", timeZone: "UTC" });
const month = (yyyyMm: string) =>
    new Date(`${yyyyMm}-01T00:00:00Z`).toLocaleDateString(undefined, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
    });

function rankings({ problem, checkedAt }: SourceStatus): Omit<Item, "name" | "state"> {
    const detail = "Fetched on Tuesdays, once you approve the run.";
    if (!checkedAt || problem === "missing") return { text: "Nothing is stored.", detail };
    if (problem === "late") {
        return { text: `Last stored ${day(checkedAt)}, over a week ago.`, detail };
    }
    return { text: `Stored ${day(checkedAt)}.`, detail };
}

function ladder({ problem, latest }: SourceStatus): Omit<Item, "name" | "state"> {
    const detail = "A new month arrives around the 5th, once you approve the run.";
    if (!latest || problem === "missing") return { text: "Nothing is stored.", detail };
    if (problem === "late") {
        return { text: `The newest month is ${month(latest)}, and a later one is due.`, detail };
    }
    return { text: `${month(latest)} is in.`, detail };
}

function tournaments(
    { problem, latest, checkedAt }: SourceStatus,
    regulation: string,
): Omit<Item, "name" | "state"> {
    const name = regulation.split("—").at(-1)?.trim().replace("Regulation", "Reg") ?? "";
    const newest = latest
        ? `The newest ${name} event is from ${day(latest)}.`
        : `No ${name} events are stored yet.`;
    if (problem === "missing") return { text: "Results have never been collected." };
    if (problem === "failed") return { text: "The last daily check didn't finish.", detail: newest };
    if (problem === "late") {
        return {
            text: `Last checked ${checkedAt ? day(checkedAt) : "at an unknown time"}, but it runs daily.`,
            detail: newest,
        };
    }
    if (problem === "no_recent_events") {
        return { text: newest, detail: "The daily check runs but finds nothing newer." };
    }
    return { text: newest, detail: "Checked daily." };
}

function connector(data: PerformanceData): Omit<Item, "name"> {
    let total = 0;
    let serverErrors = 0;
    let limited = 0;
    for (const row of data.statuses) {
        const requests = toNumber(row.requests);
        total += requests;
        if (row.status.startsWith("5")) serverErrors += requests;
        if (row.status === "429") limited += requests;
    }
    if (!total) return { state: "waiting", text: "No requests in this range." };
    return {
        state: serverErrors ? "attention" : "ok",
        text: serverErrors
            ? `${formatNumber(serverErrors)} server errors in ${formatNumber(total)} requests.`
            : `No server errors in ${formatNumber(total)} requests.`,
        detail: limited
            ? `${formatNumber(limited)} turned away by the rate limit.`
            : "None turned away by the rate limit.",
    };
}

function sourceItem(
    name: string,
    status: SourceStatus,
    describe: (status: SourceStatus) => Omit<Item, "name" | "state">,
): Item {
    if (status.problem === "unreadable") {
        return { name, state: "attention", text: "Its storage couldn't be read." };
    }
    return { name, state: status.problem ? "attention" : "ok", ...describe(status) };
}

/** What a request that has no answer yet looks like. */
function pending(names: string[], error: string | null): Item[] {
    return names.map((name) =>
        error
            ? { name, state: "attention", text: `Couldn't check: ${error}` }
            : { name, state: "waiting", text: "Checking…" },
    );
}

export function StatusPanel({
    freshness,
    performance,
}: {
    freshness: FetchState<FreshnessData>;
    performance: FetchState<PerformanceData>;
}) {
    const items: Item[] = [
        ...(performance.data
            ? [{ name: "Connector", ...connector(performance.data) }]
            : pending(["Connector"], performance.error)),
        ...(freshness.data
            ? [
                  sourceItem("In-game rankings", freshness.data.rankings, rankings),
                  sourceItem("Ladder statistics", freshness.data.ladder, ladder),
                  sourceItem("Tournament results", freshness.data.tournaments, (status) =>
                      tournaments(status, freshness.data?.regulation ?? ""),
                  ),
              ]
            : pending(
                  ["In-game rankings", "Ladder statistics", "Tournament results"],
                  freshness.error,
              )),
    ];
    // Anything that needs a look comes first.
    items.sort((a, b) => Number(b.state === "attention") - Number(a.state === "attention"));

    return (
        <ul
            aria-label="Status"
            className="divide-y divide-border overflow-hidden rounded-lg border border-border text-sm"
        >
            {items.map((item) => (
                <li
                    key={item.name}
                    className={cn(
                        "grid grid-cols-[1.25rem_1fr] gap-x-2.5 px-3.5 py-2.5 sm:grid-cols-[1.25rem_10.5rem_1fr]",
                        item.state === "attention" &&
                            "bg-[color-mix(in_srgb,var(--viz-series-2)_11%,transparent)]",
                    )}
                >
                    <Mark state={item.state} />
                    <span className="font-semibold">{item.name}</span>
                    <span className="col-start-2 sm:col-start-3">
                        {item.text}{" "}
                        {item.detail && <span className="text-muted-foreground">{item.detail}</span>}
                    </span>
                </li>
            ))}
        </ul>
    );
}

function Mark({ state }: { state: Item["state"] }): ReactNode {
    if (state === "waiting") return <span aria-hidden />;
    return (
        <span
            role="img"
            aria-label={state === "ok" ? "Fine" : "Needs a look"}
            className={cn(
                "text-center font-bold",
                state === "ok" ? "text-green-700 dark:text-green-400" : "text-(--viz-series-2)",
            )}
        >
            {state === "ok" ? "✓" : "!"}
        </span>
    );
}
