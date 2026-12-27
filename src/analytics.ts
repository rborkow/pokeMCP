/**
 * Usage recording for the connector, written to Workers Analytics Engine
 * (dataset `pokemcp-analytics`) and read back by the admin API (admin.ts).
 *
 * Nothing here identifies a person, and no tool arguments or results are
 * recorded: only which tool, which format, whether it worked, the kind of
 * problem if it did not (such as "unknown_move", never the name), how long it
 * took, and which assistant software made the request.
 *
 * A client family is what classifyClient() called the client when the row was written. The
 * muse, google and monitor families began in December 2026; earlier rows for them say "other".
 *
 * Each event type is one value of `index1`. Column positions are part of the
 * stored data, so add new columns at the end and never reuse a position.
 *
 *   tool_call     blob1 tool, blob2 format, blob3 "1"/"0" success,
 *                 blob4 (was a per-session id; always empty now), blob5 "mcp",
 *                 blob6 client family, blob7 failure reason (empty on
 *                 success; see FailReason), blob8 optional probe tag, blob9 which input
 *                 a call was refused for (our field name and an issue code, only with
 *                 reason invalid_arguments); double1 wait for stored data in ms,
 *                 double2 always 0 (see below), double3 the request's number in its isolate
 *   session       blob1 "connect", blob2 random id, blob3 "mcp", blob4 "mcp",
 *                 blob5 reported client name, blob6 reported client version,
 *                 blob7 client family, blob8 User-Agent product
 *   mcp_request   blob1 kind of request, blob2 HTTP status, blob3 client
 *                 family, blob4 rejection category, blob5 optional probe tag; doubles as in
 *                 tool_call
 *
 * double3 began in December 2026. A Worker's clock stands still while code runs, so double1
 * leaves computing out. double2 tried to include it on 2026-12-27 by reading the clock after a
 * cache lookup; in production that showed 5-8 ms for calls that Cloudflare measured at 55 ms of
 * computing, so ignore it. The admin API reads Cloudflare's own figures instead. A request whose
 * double3 is 1 also waited for its isolate to start, which no figure here includes.
 *
 * Rows written before November 2026 also include `ai_chat` events and
 * `tool_call` rows with other values in blob5; nothing writes those any more.
 */
import type { ClientFamily } from "./connector/client.js";
import type { FailReason } from "./connector/types.js";

/** Valid source tags for tracking */
export type TrackingSource = "web" | "mcp" | "rest";

/** Write one row. A failure is logged, never thrown: recording must not break an answer. */
function write(env: Env, event: string, columns: { blobs: string[]; doubles: number[] }): void {
    if (!env.ANALYTICS) {
        console.warn(`[Analytics] SKIP ${event}: ANALYTICS binding missing`);
        return;
    }
    try {
        env.ANALYTICS.writeDataPoint({ indexes: [event], ...columns });
    } catch (error) {
        console.error(`[Analytics] ${event} not recorded:`, error);
    }
}

/** double2 and double3. `isolateRequest` is 1 for the first MCP request an isolate serves. */
const isolateColumns = (isolateRequest: number | undefined) =>
    isolateRequest === undefined ? [] : [0, isolateRequest];

/** Record one tool call. Fire-and-forget: writeDataPoint does not block. */
export function trackToolCall(
    env: Env,
    toolName: string,
    format: string | undefined,
    success: boolean,
    responseTimeMs: number,
    sessionId?: string,
    source?: TrackingSource,
    client?: ClientFamily,
    reason?: FailReason,
    probe = false,
    isolateRequest?: number,
    detail?: string,
): void {
    write(env, "tool_call", {
        blobs: [
            toolName,
            format ?? "",
            success ? "1" : "0",
            sessionId ?? "",
            source ?? "",
            client ?? "",
            reason ?? "",
            ...(probe || detail ? [probe ? "probe" : ""] : []),
            ...(detail ? [detail] : []),
        ],
        doubles: [responseTimeMs, ...isolateColumns(isolateRequest)],
    });
}

/** Record a client opening a connection (an MCP `initialize`). */
export function trackConnection(
    env: Env,
    client: { name: string; version: string; family: ClientFamily; userAgentProduct: string },
): void {
    write(env, "session", {
        blobs: [
            "connect",
            // Random, never sent to the client and never reused: it only keeps
            // each connection a separate row.
            crypto.randomUUID(),
            "mcp",
            "mcp",
            client.name,
            client.version,
            client.family,
            client.userAgentProduct,
        ],
        doubles: [],
    });
}

/** Record one request to the MCP endpoint: what kind, how it ended, how long it took. */
export function trackMcpRequest(
    env: Env,
    request: {
        kind: string;
        status: number;
        durationMs: number;
        client: ClientFamily;
        rejection?: string;
        probe?: boolean;
        isolateRequest?: number;
    },
): void {
    write(env, "mcp_request", {
        blobs: [
            request.kind,
            String(request.status),
            request.client,
            ...(request.rejection || request.probe
                ? [request.rejection ?? "", request.probe ? "probe" : ""]
                : []),
        ],
        doubles: [request.durationMs, ...isolateColumns(request.isolateRequest)],
    });
}
