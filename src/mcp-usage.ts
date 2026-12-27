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

/** Whether a single tool call was answered with an error, whatever the tool itself reported. */
async function answeredWithError(response: Response): Promise<boolean> {
    try {
        const body = (await response.clone().json()) as {
            error?: unknown;
            result?: { isError?: boolean };
        };
        return body.error !== undefined || body.result?.isError === true;
    } catch {
        return false;
    }
}

/** MCP requests this isolate has served, to tell the slow first ones apart. */
let isolateRequests = 0;

/**
 * Serve one MCP request and record it. With an execution context, recording waits
 * until the answer is on its way: the clock only moves on at a wait, so the time spent
 * computing can be read after one, without holding the answer up.
 */
export async function serveMcp(
    request: Request,
    env: Env,
    ctx?: Pick<ExecutionContext, "waitUntil">,
): Promise<Response> {
    const started = Date.now();
    const isolateRequest = ++isolateRequests;
    const calls: (ConnectorCallInfo & { detail?: string })[] = [];
    let callMessage: unknown;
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
            onToolCallMessage: (message) => {
                callMessage = message;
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

    // The SDK turns a call down itself when its arguments or its result don't fit the schema.
    if (callMessage !== undefined && (await answeredWithError(response))) {
        if (calls.length === 0) {
            calls.push({ ...describeRejectedCall(callMessage), success: false, durationMs: 0 });
        } else if (calls[0].success) {
            console.error(`Connector tool ${calls[0].tool} returned a result its schema refuses`);
            calls[0] = { ...calls[0], success: false, reason: "invalid_result" };
        }
    }
    const rejection =
        response.status === 400 ? await rejectionCategory(request, response) : undefined;
    const durationMs = Date.now() - started;

    const record = (timing?: AnswerTiming) => {
        for (const call of calls) {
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
    if (!ctx) {
        record();
    } else {
        ctx.waitUntil(
            new Promise((resolve) => setTimeout(resolve, 0)).then(() =>
                record({ answerMs: Date.now() - started, isolateRequest }),
            ),
        );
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
