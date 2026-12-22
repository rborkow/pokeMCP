"use client";

import { useState } from "react";
import { ActivityLanes } from "@/components/admin/ActivityLanes";
import { ClientNames } from "@/components/admin/ClientNames";
import { Figures } from "@/components/admin/Figures";
import { clientLabel } from "@/components/admin/labels";
import { PerformancePanel } from "@/components/admin/PerformancePanel";
import { RANGES, type RangeId } from "@/components/admin/ranges";
import { StatusPanel } from "@/components/admin/StatusPanel";
import { FailureReasons, ToolsTable } from "@/components/admin/ToolsTable";
import type {
    ActivityData,
    ClientsData,
    FreshnessData,
    PerformanceData,
    ToolsData,
    WaitsData,
} from "@/components/admin/types";
import { useAdminData } from "@/components/admin/useAdminData";
import { cn } from "@/lib/utils";

export default function AdminDashboard() {
    const [range, setRange] = useState<RangeId>("7d");
    const [client, setClient] = useState<string | null>(null);

    const freshness = useAdminData<FreshnessData>("freshness");
    const activity = useAdminData<ActivityData>(`activity?range=${range}`);
    const tools = useAdminData<ToolsData>(`tools?range=${range}`);
    const waits = useAdminData<WaitsData>(
        `waits?range=${range}${client ? `&client=${encodeURIComponent(client)}` : ""}`,
    );
    const clients = useAdminData<ClientsData>(`clients?range=${range}`);
    const performance = useAdminData<PerformanceData>(`performance?range=${range}`);

    // Numbers for another range or assistant would sit under the wrong label while loading.
    const inRange = <T extends { range: string }>(data: T | null) =>
        data?.range === range ? data : null;
    const waitsNow = waits.data?.client === client ? inRange(waits.data) : null;
    const stale = [freshness, activity, tools, waits, clients, performance].some(
        (state) => state.data && state.error,
    );

    return (
        <div className="space-y-9">
            <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <fieldset className="flex gap-0.5 rounded-lg bg-muted p-1">
                        <legend className="sr-only">Range</legend>
                        {RANGES.map((option) => (
                            <button
                                key={option.id}
                                type="button"
                                aria-pressed={range === option.id}
                                onClick={() => setRange(option.id)}
                                className={cn(
                                    "rounded-md px-2 py-1 text-[0.8125rem] whitespace-nowrap transition-colors sm:px-3 sm:text-sm",
                                    range === option.id
                                        ? "bg-background font-semibold text-foreground"
                                        : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                {option.label}
                            </button>
                        ))}
                    </fieldset>
                    <p className="text-sm text-muted-foreground" role="status">
                        {stale
                            ? "Some numbers couldn't be refreshed. Trying again each minute."
                            : "Refreshes every minute"}
                    </p>
                </div>
                <StatusPanel freshness={freshness} performance={performance} />
            </div>

            <div className="space-y-3">
                {client && (
                    <p className="text-sm">
                        Showing only {clientLabel(client)}.{" "}
                        <button
                            type="button"
                            onClick={() => setClient(null)}
                            className="underline underline-offset-2"
                        >
                            Show everyone
                        </button>
                    </p>
                )}
                <Figures
                    activity={inRange(activity.data)}
                    clients={inRange(clients.data)}
                    waits={waitsNow}
                    client={client}
                />
            </div>

            <ActivityLanes state={activity} client={client} onSelect={setClient} />
            <ToolsTable
                state={tools}
                waits={waitsNow}
                comparable={inRange(activity.data)?.comparable ?? false}
                client={client}
            />
            <FailureReasons state={tools} client={client} />

            <details className="border-t border-border pt-4">
                <summary className="cursor-pointer text-sm font-medium">
                    Requests and client names
                </summary>
                <div className="mt-6 space-y-9">
                    <PerformancePanel state={performance} />
                    <ClientNames state={clients} />
                </div>
            </details>
        </div>
    );
}
