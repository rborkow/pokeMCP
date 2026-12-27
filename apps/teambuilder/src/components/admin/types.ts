import type { BucketRow } from "./series";

type Count = number | string;
export type Period = "current" | "previous";

export interface ActivityData {
    range: string;
    /** Whether the period before this one was recorded in full. */
    comparable: boolean;
    buckets: BucketRow[];
    totals: { period: Period; client: string; calls: Count; failed: Count }[];
}

export interface ToolsData {
    range: string;
    tools: { period: Period; tool: string; client: string; calls: Count; failed: Count }[];
    failures: { tool: string; reason: string; client: string; failures: Count }[];
}

export interface WaitsData {
    range: string;
    client: string | null;
    total: { period: Period; p50_ms: Count; p95_ms: Count }[];
    tools: { tool: string; p50_ms: Count; p95_ms: Count }[];
    /** Whole answers, computing included. Recorded since December 2026; absent from an older API. */
    answers?: {
        total: {
            period: Period;
            p50_ms: Count;
            p95_ms: Count;
            calls: Count;
            first_in_isolate: Count;
        }[];
        tools: { tool: string; p50_ms: Count; p95_ms: Count }[];
    };
    error?: string;
}

export interface ClientsData {
    range: string;
    connections: { period: Period; client: string; connections: Count }[];
    names: { client: string; client_name: string; user_agent: string; connections: Count }[];
}

export interface PerformanceData {
    range: string;
    requests: {
        kind: string;
        requests: Count;
        errors: Count;
        avg_ms: Count;
        p50_ms?: Count;
        p95_ms?: Count;
    }[];
    statuses: { status: string; requests: Count }[];
    percentilesError?: string;
}

export interface SourceStatus {
    problem: "missing" | "late" | "failed" | "no_recent_events" | "unreadable" | null;
    latest: string | null;
    checkedAt: string | null;
}

export interface FreshnessData {
    regulation: string;
    rankings: SourceStatus;
    ladder: SourceStatus;
    tournaments: SourceStatus;
}
