/**
 * Admin API behind the site's /admin dashboard.
 *
 * Usage comes from Cloudflare Analytics Engine over its REST API, and data
 * freshness from KV and D1 (admin-freshness.ts). Every endpoint requires a
 * valid Cloudflare Access token. Event types and column meanings are
 * documented in analytics.ts.
 */
import { getFreshness } from "./admin-freshness.js";
import type { ClientFamily } from "./connector/client.js";

// --- Cloudflare Access JWT validation ---

interface AccessJwtPayload {
    iss: string;
    sub: string;
    email?: string;
    exp: number;
    iat: number;
}

/**
 * Validate Cloudflare Access JWT from request headers.
 * Returns the decoded payload if valid, null otherwise.
 *
 * In production, this validates against the Access certs endpoint.
 * For local dev (no CF_ACCESS_TEAM_DOMAIN), it allows all requests.
 */
async function validateAccessJwt(request: Request, env: Env): Promise<AccessJwtPayload | null> {
    // Skip auth in development (no team domain configured)
    if (!env.CF_ACCESS_TEAM_DOMAIN) {
        const environment = (env as unknown as Record<string, unknown>).ENVIRONMENT;
        if (environment === "production") {
            console.error(
                "[Admin] CRITICAL: CF_ACCESS_TEAM_DOMAIN not set in production - denying access",
            );
            return null;
        }
        console.warn(
            "[Admin] Auth bypassed - CF_ACCESS_TEAM_DOMAIN not configured (dev/staging mode)",
        );
        return { iss: "dev", sub: "dev", email: "dev@localhost", exp: 0, iat: 0 };
    }

    const jwt =
        request.headers.get("Cf-Access-Jwt-Assertion") ||
        getCookieValue(request.headers.get("Cookie") || "", "CF_Authorization");

    if (!jwt) return null;

    try {
        // Fetch Access public keys
        const certsUrl = `https://${env.CF_ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`;
        const certsResponse = await fetch(certsUrl);
        if (!certsResponse.ok) return null;

        const certs = (await certsResponse.json()) as { keys: JsonWebKey[] };

        // Try each key to verify the JWT
        for (const jwk of certs.keys) {
            try {
                const key = await crypto.subtle.importKey(
                    "jwk",
                    jwk,
                    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
                    false,
                    ["verify"],
                );

                const parts = jwt.split(".");
                if (parts.length !== 3) continue;

                const header = parts[0];
                const payload = parts[1];
                const signature = parts[2];

                const data = new TextEncoder().encode(`${header}.${payload}`);
                const sig = base64UrlDecode(signature);

                const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, data);

                if (valid) {
                    const decoded = JSON.parse(atob(base64UrlToBase64(payload)));
                    // Check expiration
                    if (decoded.exp && decoded.exp < Date.now() / 1000) continue;
                    return decoded as AccessJwtPayload;
                }
            } catch {
                // Key didn't verify, try next
            }
        }
    } catch (error) {
        console.error("[Admin] JWT validation error:", error);
    }

    return null;
}

function getCookieValue(cookieHeader: string, name: string): string | null {
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
    return match ? match[1] : null;
}

function base64UrlToBase64(base64Url: string): string {
    return base64Url.replace(/-/g, "+").replace(/_/g, "/");
}

function base64UrlDecode(base64Url: string): ArrayBuffer {
    const base64 = base64UrlToBase64(base64Url);
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}

// --- Analytics Engine SQL queries ---

interface AnalyticsQueryResult {
    data: Record<string, unknown>[];
    rows: number;
}

async function queryAnalyticsEngine(
    env: Env,
    sql: string,
    retries = 3,
): Promise<AnalyticsQueryResult> {
    if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
        throw new Error("Analytics Engine credentials not configured");
    }

    for (let attempt = 0; attempt <= retries; attempt++) {
        const response = await fetch(
            `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`,
            {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
                    "Content-Type": "text/plain",
                },
                body: sql,
            },
        );

        if (response.status === 429 && attempt < retries) {
            // Exponential backoff: 500ms, 1s, 2s
            const delay = 500 * 2 ** attempt;
            console.warn(`[Admin] Analytics Engine rate limited, retrying in ${delay}ms...`);
            await new Promise((resolve) => setTimeout(resolve, delay));
            continue;
        }

        if (!response.ok) {
            const errorText = await response.text();
            console.error("[Admin] Analytics Engine query failed:", response.status, errorText);

            // 422 typically means the dataset table doesn't exist yet (no data written)
            // Return empty results instead of erroring, but log for diagnostics
            if (response.status === 422) {
                console.error("[Admin] Analytics Engine 422:", errorText);
                return { data: [], rows: 0 };
            }

            throw new Error(`Analytics Engine query failed: ${response.status}`);
        }

        const result = (await response.json()) as {
            data: Record<string, unknown>[];
            rows: number;
        };
        return result;
    }

    throw new Error("Analytics Engine query failed: max retries exceeded");
}

interface Range {
    id: string;
    ms: number;
    /** The length as an Analytics Engine interval, and twice that. */
    sql: string;
    doubled: string;
    /** Width of one chart column. */
    bucket: string;
}

const HOUR_MS = 3_600_000;
const RANGES: readonly Range[] = [
    { id: "1h", ms: HOUR_MS, sql: "'1' HOUR", doubled: "'2' HOUR", bucket: "'5' MINUTE" },
    {
        id: "24h",
        ms: 24 * HOUR_MS,
        sql: "'24' HOUR",
        doubled: "'48' HOUR",
        bucket: "'1' HOUR",
    },
    {
        id: "7d",
        ms: 7 * 24 * HOUR_MS,
        sql: "'7' DAY",
        doubled: "'14' DAY",
        bucket: "'6' HOUR",
    },
    {
        id: "30d",
        ms: 30 * 24 * HOUR_MS,
        sql: "'30' DAY",
        doubled: "'60' DAY",
        bucket: "'1' DAY",
    },
    // Analytics Engine keeps about 90 days, so this has no earlier period to compare with.
    {
        id: "90d",
        ms: 90 * 24 * HOUR_MS,
        sql: "'90' DAY",
        doubled: "'90' DAY",
        bucket: "'1' DAY",
    },
];

/** Only these fixed values reach SQL, never the parameter itself. */
function parseRange(url: URL): Range {
    const id = url.searchParams.get("range") ?? "24h";
    return RANGES.find((range) => range.id === id) ?? RANGES[1];
}

const CLIENT_FAMILIES: readonly ClientFamily[] = [
    "claude",
    "chatgpt",
    "codex",
    "muse",
    "google",
    "monitor",
    "other",
];

/** The assistant to narrow to, or undefined for everyone. Fixed values, like the range. */
function parseClient(url: URL): ClientFamily | undefined {
    const client = url.searchParams.get("client");
    return CLIENT_FAMILIES.find((family) => family === client);
}

// --- Admin API handlers ---
//
// Column meanings are documented in analytics.ts. Counts use
// `_sample_interval` so they stay right if Analytics Engine samples the data.

const DATASET = '"pokemcp-analytics"';
const TOOL_CALLS = "index1 = 'tool_call' AND blob8 != 'probe'";
const CALLS = `sum(_sample_interval) as calls,
            sum(if(blob3 = '0', _sample_interval, 0)) as failed`;
const WAITS = `quantileExactWeighted(0.5)(double1, _sample_interval) as p50_ms,
            quantileExactWeighted(0.95)(double1, _sample_interval) as p95_ms`;
/** Splits a doubled window into the range asked for and the one before it. */
const period = (range: Range) =>
    `if(timestamp > NOW() - INTERVAL ${range.sql}, 'current', 'previous') as period`;

/**
 * Run a query whose failure must not take the rest of a response with it.
 * Percentiles use a function the core queries do not, so they are fetched
 * separately and simply left out if that query is rejected.
 */
async function queryOptional(
    env: Env,
    sql: string,
): Promise<{ data: Record<string, unknown>[]; error?: string }> {
    try {
        const result = await queryAnalyticsEngine(env, sql);
        return { data: result.data };
    } catch (error) {
        return { data: [], error: error instanceof Error ? error.message : String(error) };
    }
}

/** Tool calls over time by assistant, and their totals against the period before. */
async function handleActivity(env: Env, url: URL): Promise<Response> {
    const range = parseRange(url);

    // Serialized, like every handler here, to stay under Analytics Engine's rate limit.
    const buckets = await queryAnalyticsEngine(
        env,
        `SELECT
            toStartOfInterval(timestamp, INTERVAL ${range.bucket}) as bucket,
            blob6 as client,
            ${CALLS}
        FROM ${DATASET}
        WHERE ${TOOL_CALLS} AND timestamp > NOW() - INTERVAL ${range.sql}
        GROUP BY bucket, client
        ORDER BY bucket ASC`,
    );
    const totals = await queryAnalyticsEngine(
        env,
        `SELECT ${period(range)}, blob6 as client, ${CALLS}
        FROM ${DATASET}
        WHERE ${TOOL_CALLS} AND timestamp > NOW() - INTERVAL ${range.doubled}
        GROUP BY period, client`,
    );
    const oldest = await queryAnalyticsEngine(
        env,
        `SELECT min(timestamp) as oldest FROM ${DATASET} WHERE ${TOOL_CALLS}`,
    );

    return jsonResponse({
        range: range.id,
        comparable: coversPreviousPeriod(oldest.data[0]?.oldest, range, Date.now()),
        buckets: buckets.data,
        totals: totals.data,
    });
}

/**
 * Whether recording had started by the beginning of the previous period.
 * Otherwise the change would compare a full period with part of one.
 */
export function coversPreviousPeriod(oldest: unknown, range: { ms: number }, now: number): boolean {
    // "2026-11-12 20:02:13", in UTC without saying so.
    const time = Date.parse(`${String(oldest).replace(" ", "T")}Z`);
    return time <= now - 2 * range.ms;
}

async function handleTools(env: Env, url: URL): Promise<Response> {
    const range = parseRange(url);

    const tools = await queryAnalyticsEngine(
        env,
        `SELECT ${period(range)}, blob1 as tool, blob6 as client, ${CALLS}
        FROM ${DATASET}
        WHERE ${TOOL_CALLS} AND timestamp > NOW() - INTERVAL ${range.doubled}
        GROUP BY period, tool, client`,
    );
    // Failure reasons were first recorded in late November 2026; older failed
    // calls have an empty blob7 and show as "not recorded".
    const failures = await queryAnalyticsEngine(
        env,
        `SELECT
            blob1 as tool,
            blob7 as reason,
            blob6 as client,
            sum(_sample_interval) as failures
        FROM ${DATASET}
        WHERE ${TOOL_CALLS} AND blob3 = '0' AND timestamp > NOW() - INTERVAL ${range.sql}
        GROUP BY tool, reason, client
        ORDER BY failures DESC`,
    );

    return jsonResponse({ range: range.id, tools: tools.data, failures: failures.data });
}

/**
 * How long tool calls waited for stored data. The Worker can't time its own computing,
 * so `server` adds what Cloudflare measured from outside, for all requests together.
 *
 * Percentiles can't be added up across assistants, so this takes the filter.
 */
async function handleWaits(env: Env, url: URL): Promise<Response> {
    const range = parseRange(url);
    const client = parseClient(url);
    const calls = `${TOOL_CALLS}${client ? ` AND blob6 = '${client}'` : ""}`;

    // Beside the queries below, and not for one assistant, which it can't be narrowed to.
    const server = client ? [] : queryServerTimes(env, range);
    const total = await queryOptional(
        env,
        `SELECT ${period(range)}, ${WAITS}
        FROM ${DATASET}
        WHERE ${calls} AND timestamp > NOW() - INTERVAL ${range.doubled}
        GROUP BY period`,
    );
    const tools = await queryOptional(
        env,
        `SELECT blob1 as tool, ${WAITS}
        FROM ${DATASET}
        WHERE ${calls} AND timestamp > NOW() - INTERVAL ${range.sql}
        GROUP BY tool`,
    );

    return jsonResponse({
        range: range.id,
        client: client ?? null,
        total: total.data,
        tools: tools.data,
        server: await server,
        error: total.error ?? tools.error,
    });
}

/** The Worker these figures are about; staging and local development have none of their own. */
const WORKER_NAME = "pokemon-mcp-production";
/** Cloudflare answers for at most 32 days at a time. */
const MAX_SERVER_TIME_MS = 32 * 24 * HOUR_MS;
const SERVER_TIMES_TIMEOUT_MS = 5000;
const SERVER_TIMES = `query ($account: String!, $worker: String!, $before: Time!, $from: Time!, $to: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
        current: workersInvocationsAdaptive(limit: 1, filter: { scriptName: $worker, datetime_geq: $from, datetime_lt: $to }) {
            quantiles { cpuTimeP95 wallTimeP95 }
        }
        previous: workersInvocationsAdaptive(limit: 1, filter: { scriptName: $worker, datetime_geq: $before, datetime_lt: $from }) {
            quantiles { cpuTimeP95 wallTimeP95 }
        }
    } }
}`;

interface ServerTime {
    period: "current" | "previous";
    /** The whole request, and the computing in it. Neither includes starting a server. */
    p95_ms: number;
    compute_p95_ms: number;
}

/** Cloudflare's own timing of every request to the Worker. Empty when it can't be read. */
async function queryServerTimes(env: Env, range: Range): Promise<ServerTime[]> {
    if (range.ms > MAX_SERVER_TIME_MS) return [];
    if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) return [];
    const now = Date.now();
    const at = (msAgo: number) => new Date(now - msAgo).toISOString();
    try {
        const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
            method: "POST",
            signal: AbortSignal.timeout(SERVER_TIMES_TIMEOUT_MS),
            headers: {
                Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                query: SERVER_TIMES,
                variables: {
                    account: env.CLOUDFLARE_ACCOUNT_ID,
                    worker: WORKER_NAME,
                    before: at(2 * range.ms),
                    from: at(range.ms),
                    to: at(0),
                },
            }),
        });
        type Rows = { quantiles: { cpuTimeP95: number; wallTimeP95: number } }[];
        const body = (await response.json()) as {
            errors?: { message: string }[] | null;
            data?: {
                viewer: { accounts: Record<ServerTime["period"], Rows>[] };
            } | null;
        };
        const account = body.data?.viewer.accounts[0];
        if (!response.ok || body.errors?.length || !account) {
            throw new Error(body.errors?.[0]?.message ?? `HTTP ${response.status}`);
        }
        // Reported in microseconds.
        return (["current", "previous"] as const).flatMap((period) =>
            (account[period] ?? [])
                .filter(
                    ({ quantiles }) =>
                        Number.isFinite(quantiles?.wallTimeP95) &&
                        Number.isFinite(quantiles?.cpuTimeP95),
                )
                .map(({ quantiles }) => ({
                    period,
                    p95_ms: quantiles.wallTimeP95 / 1000,
                    compute_p95_ms: quantiles.cpuTimeP95 / 1000,
                })),
        );
    } catch (error) {
        console.error("[Admin] Server times not read:", error);
        return [];
    }
}

/** Who is connecting: which assistant, and what its client calls itself. */
async function handleClients(env: Env, url: URL): Promise<Response> {
    const range = parseRange(url);

    const connections = await queryAnalyticsEngine(
        env,
        `SELECT ${period(range)}, blob7 as client, sum(_sample_interval) as connections
        FROM ${DATASET}
        WHERE index1 = 'session' AND blob1 = 'connect'
            AND timestamp > NOW() - INTERVAL ${range.doubled}
        GROUP BY period, client`,
    );
    const names = await queryAnalyticsEngine(
        env,
        `SELECT
            blob7 as client,
            blob5 as client_name,
            blob8 as user_agent,
            sum(_sample_interval) as connections
        FROM ${DATASET}
        WHERE index1 = 'session' AND blob1 = 'connect'
            AND timestamp > NOW() - INTERVAL ${range.sql}
        GROUP BY client, client_name, user_agent
        ORDER BY connections DESC
        LIMIT 50`,
    );

    return jsonResponse({ range: range.id, connections: connections.data, names: names.data });
}

/** How the endpoint is performing: every request by kind, with errors and latency. */
async function handlePerformance(env: Env, url: URL): Promise<Response> {
    const range = parseRange(url);

    const requests = await queryAnalyticsEngine(
        env,
        `SELECT
            blob1 as kind,
            sum(_sample_interval) as requests,
            sum(if(blob2 != '200' AND blob2 != '202', _sample_interval, 0)) as errors,
            sum(double1 * _sample_interval) / sum(_sample_interval) as avg_ms
        FROM ${DATASET}
        WHERE index1 = 'mcp_request' AND blob5 != 'probe'
            AND timestamp > NOW() - INTERVAL ${range.sql}
        GROUP BY kind
        ORDER BY requests DESC`,
    );
    const percentiles = await queryOptional(
        env,
        `SELECT
            blob1 as kind,
            quantileExactWeighted(0.5)(double1, _sample_interval) as p50_ms,
            quantileExactWeighted(0.95)(double1, _sample_interval) as p95_ms
        FROM ${DATASET}
        WHERE index1 = 'mcp_request' AND blob5 != 'probe'
            AND timestamp > NOW() - INTERVAL ${range.sql}
        GROUP BY kind`,
    );
    const statuses = await queryAnalyticsEngine(
        env,
        `SELECT
            blob2 as status,
            sum(_sample_interval) as requests
        FROM ${DATASET}
        WHERE index1 = 'mcp_request' AND blob5 != 'probe'
            AND timestamp > NOW() - INTERVAL ${range.sql}
        GROUP BY status
        ORDER BY requests DESC`,
    );

    const byKind = new Map(percentiles.data.map((row) => [row.kind, row]));
    return jsonResponse({
        range: range.id,
        requests: requests.data.map((row) => ({ ...row, ...(byKind.get(row.kind) || {}) })),
        statuses: statuses.data,
        percentilesError: percentiles.error,
    });
}

// --- Diagnostics endpoint ---

async function handleDiagnostics(env: Env): Promise<Response> {
    const diagnostics: Record<string, unknown> = {
        timestamp: new Date().toISOString(),
        bindings: {
            ANALYTICS: !!env.ANALYTICS,
            CLOUDFLARE_API_TOKEN: !!env.CLOUDFLARE_API_TOKEN,
            CLOUDFLARE_ACCOUNT_ID: !!env.CLOUDFLARE_ACCOUNT_ID,
            CF_ACCESS_TEAM_DOMAIN: !!env.CF_ACCESS_TEAM_DOMAIN,
        },
        environment: (env as unknown as Record<string, unknown>).ENVIRONMENT ?? "unknown",
    };

    // Test write path
    if (env.ANALYTICS) {
        try {
            env.ANALYTICS.writeDataPoint({
                indexes: ["diagnostic"],
                blobs: ["test", new Date().toISOString()],
                doubles: [1],
            });
            diagnostics.writeTest = { success: true };
        } catch (error) {
            diagnostics.writeTest = {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    } else {
        diagnostics.writeTest = { success: false, error: "ANALYTICS binding missing" };
    }

    // Test read path — raw HTTP response, not the swallowed version
    if (env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID) {
        try {
            const response = await fetch(
                `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`,
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
                        "Content-Type": "text/plain",
                    },
                    body: "SELECT count() as total FROM \"pokemcp-analytics\" WHERE timestamp > NOW() - INTERVAL '1' HOUR",
                },
            );
            const body = await response.text();
            diagnostics.readTest = {
                status: response.status,
                body: body.substring(0, 500),
            };
        } catch (error) {
            diagnostics.readTest = {
                status: 0,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    } else {
        diagnostics.readTest = {
            status: 0,
            error: "Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID",
        };
    }

    return jsonResponse(diagnostics);
}

// --- Request router ---

function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data, null, 2), {
        status,
        headers: {
            "Content-Type": "application/json",
            "Cache-Control": "private, max-age=30",
        },
    });
}

/**
 * Main admin request handler. Called from index.ts for /admin/* routes.
 */
export async function handleAdminRequest(request: Request, env: Env): Promise<Response> {
    // CORS preflight
    if (request.method === "OPTIONS") {
        return new Response(null, {
            headers: {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type, Cf-Access-Jwt-Assertion, Cookie",
                "Access-Control-Max-Age": "86400",
            },
        });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace("/admin/api/", "").replace(/\/$/, "");

    // All admin endpoints require Cloudflare Access JWT
    const jwtPayload = await validateAccessJwt(request, env);
    if (!jwtPayload) {
        return jsonResponse({ error: "Unauthorized" }, 401);
    }

    try {
        switch (path) {
            case "freshness":
                return jsonResponse(await getFreshness(env));
            case "activity":
                return await handleActivity(env, url);
            case "tools":
                return await handleTools(env, url);
            case "waits":
                return await handleWaits(env, url);
            case "clients":
                return await handleClients(env, url);
            case "performance":
                return await handlePerformance(env, url);
            case "diagnostics":
                return await handleDiagnostics(env);
            default:
                return jsonResponse({ error: "Not found", path }, 404);
        }
    } catch (error) {
        console.error("[Admin] Request error:", error);
        return jsonResponse(
            {
                error: "Internal server error",
                details: error instanceof Error ? error.message : String(error),
            },
            500,
        );
    }
}
