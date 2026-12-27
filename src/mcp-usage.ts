/**
 * The MCP endpoint with usage recording around it.
 *
 * Records, for every request, what kind it was, how it ended and how long it
 * took; for every connection, which assistant software opened it; and for
 * every tool call, the tool, format, outcome and duration. See analytics.ts
 * for exactly what is stored. Imports nothing Workers-only, so it runs under
 * `node --test` with a stand-in for the Analytics Engine binding.
 */
import { type AnswerTiming, trackConnection, trackMcpRequest, trackToolCall } from "./analytics.js";
import { classifyClient, cleanClientLabel, userAgentProduct } from "./connector/client.js";
import { handleMcpRequest } from "./connector/http.js";
import type { ConnectorCallInfo } from "./connector/register.js";
import { describeRejectedCall } from "./connector/rejected-calls.js";

// Classify only SDK error codes and known protocol revisions. Never persist a
// response body, raw header value, message id, or client-provided error text.
async function rejectionCategory(request: Request, response: Response): Promise<string> {
    const version = request.headers.get("mcp-protocol-version");
    const protocol = !version
        ? "missing"
        : ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25", "2026-07-28"].includes(version)
          ? version
          : "other";
    try {
        const body = (await response.clone().json()) as { error?: { code?: number } };
        const code = body?.error?.code;
        if (code !== undefined && [-32700, -32600, -32602, -32020, -32000, -32021].includes(code))
            return `${protocol}/${code}`;
    } catch {
        // A non-JSON error must still reach the caller unchanged.
    }
    return `${protocol}/other`;
}

interface Reply {
    id?: unknown;
    error?: unknown;
    result?: { isError?: boolean };
}

type RecordedCall = ConnectorCallInfo & { detail?: string };

/**
 * The calls as the assistant saw them end. The SDK turns a call down itself when its
 * arguments or its result don't fit the schema: the first never reaches a tool, and the
 * second leaves the tool's own report saying it worked.
 */
async function withRefusals(
    calls: RecordedCall[],
    body: unknown,
    reply: Response,
): Promise<RecordedCall[]> {
    let replies: Reply[];
    try {
        replies = [await reply.json()].flat() as Reply[];
    } catch {
        return calls;
    }
    const failed = new Set(
        replies.filter((r) => r?.error !== undefined || r?.result?.isError).map((r) => r.id),
    );
    const recorded = [...calls];
    const matched = new Set<number>();
    for (const message of [body].flat() as { id?: unknown; method?: unknown }[]) {
        if (message?.method !== "tools/call" || !failed.has(message.id)) continue;
        const refused = describeRejectedCall(message);
        const ran = (success: boolean) =>
            calls.findIndex(
                (call, i) =>
                    call.tool === refused.tool && call.success === success && !matched.has(i),
            );
        if (refused.reason === "invalid_arguments" || !refused.tool) {
            recorded.push({ ...refused, success: false, durationMs: 0 });
            continue;
        }
        const own = ran(false);
        const index = own >= 0 ? own : ran(true);
        if (index < 0) {
            recorded.push({ ...refused, success: false, durationMs: 0 });
            continue;
        }
        matched.add(index);
        if (own < 0) {
            console.error(`Connector tool ${refused.tool} returned a result its schema refuses`);
            recorded[index] = { ...calls[index], success: false, reason: "invalid_result" };
        }
    }
    return recorded;
}

/**
 * The time with computing included. On Workers the clock stands still while code runs and
 * moves on only when real I/O completes; a timer doesn't do, since the clock then reads the
 * time the timer was due. So look something up in this location's cache, which adds a few
 * milliseconds to the reading.
 */
async function timeAfterComputing(): Promise<number> {
    try {
        const { default: cache } = caches as unknown as { default?: Cache };
        await cache?.match("https://api.pokemcp.com/.clock");
    } catch {
        // Not on Workers, where the clock runs normally, or the cache is unavailable.
    }
    return Date.now();
}

/** MCP requests this isolate has served, to tell the slow first ones apart. */
let isolateRequests = 0;

/**
 * Serve one MCP request and record it. With an execution context, recording happens
 * beside the answer instead of before it, and covers the time spent computing too.
 * `started` is when the Worker received the request.
 */
export async function serveMcp(
    request: Request,
    env: Env,
    ctx?: Pick<ExecutionContext, "waitUntil">,
    started = Date.now(),
): Promise<Response> {
    const isolateRequest = request.method === "OPTIONS" ? 0 : ++isolateRequests;
    const calls: RecordedCall[] = [];
    let callBody: unknown;
    const userAgent = request.headers.get("User-Agent");
    // A 2025-era tool call carries no client name, so it is attributed by
    // User-Agent. A connection, and every 2026-07-28 request, also has the name
    // the client reports, which is more reliable.
    const probe = userAgentProduct(userAgent) === "pokeMCP-probe";
    let client = classifyClient(null, userAgent);
    let kind = request.method === "POST" ? "unread" : `http_${request.method.toLowerCase()}`;

    let response: Response;
    try {
        response = await handleMcpRequest(request, env, {
            onRequestKind: (requestKind) => {
                kind = requestKind;
            },
            onInitialize: (info) => {
                client = classifyClient(info.name, userAgent);
                trackConnection(env, {
                    name: cleanClientLabel(info.name),
                    version: cleanClientLabel(info.version),
                    family: client,
                    userAgentProduct: userAgentProduct(userAgent),
                });
            },
            onClientInfo: (info) => {
                client = classifyClient(info.name, userAgent);
            },
            onToolCalls: (body) => {
                callBody = body;
            },
            onCall: (call) => calls.push(call),
        });
    } catch (error) {
        console.error("MCP request failed:", error);
        response = new Response(
            JSON.stringify({
                jsonrpc: "2.0",
                error: { code: -32603, message: "Internal error. Please try again." },
                id: null,
            }),
            { status: 500, headers: { "Content-Type": "application/json" } },
        );
    }

    // Browser preflights carry no work and would only add noise.
    if (request.method === "OPTIONS") return response;

    const rejection =
        response.status === 400 ? await rejectionCategory(request, response) : undefined;
    const durationMs = Date.now() - started;

    // Any other status is a refusal of the request itself, which its own row records.
    const reply = callBody !== undefined && response.ok ? response.clone() : undefined;

    const record = async (timing?: AnswerTiming) => {
        for (const call of reply ? await withRefusals(calls, callBody, reply) : calls) {
            trackToolCall(
                env,
                call.tool,
                call.format,
                call.success,
                call.durationMs,
                undefined,
                "mcp",
                client,
                call.reason,
                probe,
                timing,
                call.detail,
            );
        }
        trackMcpRequest(env, {
            kind,
            status: response.status,
            probe,
            rejection,
            durationMs,
            client,
            timing,
        });
    };
    if (ctx) {
        ctx.waitUntil(
            timeAfterComputing().then((now) => record({ answerMs: now - started, isolateRequest })),
        );
    } else {
        await record();
    }
    return response;
}

/** Record a request that was turned away by the rate limit before it was handled. */
export function recordRateLimited(request: Request, env: Env): void {
    trackMcpRequest(env, {
        kind: "rate_limited",
        status: 429,
        durationMs: 0,
        client: classifyClient(null, request.headers.get("User-Agent")),
    });
}
