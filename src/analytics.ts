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
 *                 double2 time to answer in ms, double3 the request's number in its isolate
 *   session       blob1 "connect", blob2 random id, blob3 "mcp", blob4 "mcp",
 *                 blob5 reported client name, blob6 reported client version,
 *                 blob7 client family, blob8 User-Agent product
 *   mcp_request   blob1 kind of request, blob2 HTTP status, blob3 client
 *                 family, blob4 rejection category, blob5 optional probe tag; doubles as in
 *                 tool_call
 *
 * double2 and double3 began in December 2026, so a row has them when double3 is above 0. A
 * Worker's clock stands still while code runs, so double1 leaves computing out; double2 is
 * read after a cache lookup beside the answer, and includes it. Neither includes starting the
 * isolate, which happens before any of our code: a request whose double3 is 1 waited for that too.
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

/** How long an answer took including computing, and how new the isolate that gave it was. */
export interface AnswerTiming {
    answerMs: number;
    /** 1 for the first MCP request an isolate serves. */
    isolateRequest: number;
}

const timingColumns = (timing: AnswerTiming | undefined) =>
    timing ? [timing.answerMs, timing.isolateRequest] : [];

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
    timing?: AnswerTiming,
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
        doubles: [responseTimeMs, ...timingColumns(timing)],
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
        timing?: AnswerTiming;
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
        doubles: [request.durationMs, ...timingColumns(request.timing)],
    });
}
