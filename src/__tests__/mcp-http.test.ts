/**
 * Tests for the connector's stateless HTTP endpoint (src/connector/http.ts).
 *
 * The first test in each era drives the endpoint with the MCP SDK's own
 * Streamable HTTP client, so it covers what a real client does on connect. The
 * rest pin the wire behaviour clients depend on. The endpoint serves both the
 * 2025-era protocol (an `initialize` handshake) and 2026-07-28 (stateless, with
 * per-request `_meta` and `Mcp-Method` / `Mcp-Name` headers).
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import {
    handleMcpRequest,
    LIST_CACHE_TTL_MS,
    MAX_BATCH_MESSAGES,
    MAX_BODY_BYTES,
    type McpClientInfo,
} from "../connector/http.js";
import type { ConnectorCallInfo } from "../connector/register.js";
import { CONNECTOR_TOOLS } from "../connector/tools.js";

const URL_MCP = "https://api.pokemcp.com/mcp";
// The tools used here read only bundled data, so no KV or D1 is needed.
const env = {} as Env;

const JSON_HEADERS = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
    return new Request(URL_MCP, {
        method: "POST",
        headers: { ...JSON_HEADERS, ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
    });
}

const toolsList = (id: number | string) => ({ jsonrpc: "2.0", id, method: "tools/list" });
const lookup = (id: number, pokemon: string) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "lookup_pokemon", arguments: { pokemon } },
});

describe("stateless MCP endpoint", () => {
    it("serves a real MCP client: connect, list tools, call a tool", async () => {
        const calls: ConnectorCallInfo[] = [];
        const clients: McpClientInfo[] = [];
        const methods: string[] = [];

        const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
            fetch: async (input, init) => {
                const request = new Request(input as string | URL, init as RequestInit);
                methods.push(request.method);
                return handleMcpRequest(request, env, {
                    onCall: (info) => calls.push(info),
                    onInitialize: (client) => clients.push(client),
                });
            },
        });
        const client = new Client({ name: "test-client", version: "9.9.9" });
        await client.connect(transport);

        assert.equal(client.getServerVersion()?.name, "vgc-teambuilder");
        // Clients that show MCP server icons get the listing artwork over HTTP.
        assert.deepEqual(
            client.getServerVersion()?.icons?.map((icon) => icon.mimeType),
            ["image/png", "image/svg+xml"],
        );
        assert.deepEqual(clients, [{ name: "test-client", version: "9.9.9" }]);
        assert.equal(transport.sessionId, undefined, "no session is issued");

        const { tools } = await client.listTools();
        assert.equal(tools.length, CONNECTOR_TOOLS.length);

        const result = await client.callTool({ name: "list_formats", arguments: {} });
        assert.equal(result.isError, undefined);
        assert.ok((result.structuredContent as { formats: unknown[] }).formats.length > 0);
        assert.deepEqual(
            calls.map((call) => [call.tool, call.success]),
            [["list_formats", true]],
        );

        await client.close();
        assert.ok(methods.includes("POST"));
    });

    it("answers a request that never initialized and carries an old session id", async () => {
        const response = await handleMcpRequest(
            post(toolsList(7), { "mcp-session-id": "a".repeat(64) }),
            env,
        );
        assert.equal(response.status, 200);
        assert.match(response.headers.get("Content-Type") ?? "", /^application\/json/);
        assert.equal(response.headers.get("mcp-session-id"), null);

        const body = (await response.json()) as { id: number; result: { tools: unknown[] } };
        assert.equal(body.id, 7);
        assert.equal(body.result.tools.length, CONNECTOR_TOOLS.length);
    });

    it("keeps concurrent requests apart", async () => {
        const names = ["Garchomp", "Kingambit", "Incineroar", "Rillaboom", "Sneasler", "Pelipper"];
        const responses = await Promise.all(
            names.map((name, index) => handleMcpRequest(post(lookup(index + 1, name)), env)),
        );
        const bodies = (await Promise.all(responses.map((r) => r.json()))) as {
            id: number;
            result: { structuredContent: { name: string } };
        }[];
        bodies.forEach((body, index) => {
            assert.equal(body.id, index + 1);
            assert.equal(body.result.structuredContent.name, names[index]);
        });
    });

    it("accepts a notification without a reply body", async () => {
        const response = await handleMcpRequest(
            post({ jsonrpc: "2.0", method: "notifications/initialized" }),
            env,
        );
        assert.equal(response.status, 202);
    });

    it("reports a tool failure as a tool error, not an HTTP error", async () => {
        const response = await handleMcpRequest(post(lookup(1, "Notapokemonatall")), env);
        assert.equal(response.status, 200);
        const body = (await response.json()) as { result: { isError?: boolean } };
        assert.equal(body.result.isError, true);
    });

    for (const method of ["GET", "DELETE"]) {
        it(`refuses ${method}, which has nothing to act on without sessions`, async () => {
            const response = await handleMcpRequest(new Request(URL_MCP, { method }), env);
            assert.equal(response.status, 405);
            assert.equal(response.headers.get("Allow"), "POST, OPTIONS");
            assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
        });
    }

    it("answers a browser preflight", async () => {
        const response = await handleMcpRequest(
            new Request(URL_MCP, {
                method: "OPTIONS",
                headers: { Origin: "https://example.com", "Access-Control-Request-Method": "POST" },
            }),
            env,
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
        assert.match(response.headers.get("Access-Control-Allow-Headers") ?? "", /mcp-session-id/);
        assert.match(response.headers.get("Access-Control-Allow-Methods") ?? "", /POST/);
    });

    it("rejects a body that is not JSON", async () => {
        const response = await handleMcpRequest(post("{not json"), env);
        assert.equal(response.status, 400);
        const body = (await response.json()) as { error: { code: number } };
        assert.equal(body.error.code, -32700);
        assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
    });

    it("rejects a client that does not accept both response types", async () => {
        const response = await handleMcpRequest(
            new Request(URL_MCP, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(toolsList(1)),
            }),
            env,
        );
        assert.equal(response.status, 406);
    });

    it("refuses a batch larger than the limit without running any of it", async () => {
        const calls: ConnectorCallInfo[] = [];
        const batch = Array.from({ length: MAX_BATCH_MESSAGES + 1 }, (_, i) =>
            lookup(i + 1, "Garchomp"),
        );
        const response = await handleMcpRequest(post(batch), env, {
            onCall: (info) => calls.push(info),
        });
        assert.equal(response.status, 400);
        const body = (await response.json()) as { error: { code: number; message: string } };
        assert.equal(body.error.code, -32600);
        assert.match(body.error.message, /Too many messages/);
        assert.equal(calls.length, 0);
    });

    it("still answers a small batch", async () => {
        const response = await handleMcpRequest(post([toolsList(1), lookup(2, "Garchomp")]), env);
        assert.equal(response.status, 200);
        const body = (await response.json()) as { id: number }[];
        assert.deepEqual(body.map((message) => message.id).sort(), [1, 2]);
    });

    it("refuses an oversized body, whether or not its length is declared", async () => {
        const huge = JSON.stringify({ ...toolsList(1), padding: "x".repeat(MAX_BODY_BYTES) });

        const declared = await handleMcpRequest(
            post(huge, { "Content-Length": String(huge.length) }),
            env,
        );
        assert.equal(declared.status, 413);

        // A streamed body carries no Content-Length, so the cap is enforced while reading.
        const streamed = await handleMcpRequest(
            new Request(URL_MCP, {
                method: "POST",
                headers: JSON_HEADERS,
                body: new Blob([huge]).stream(),
                duplex: "half",
            } as RequestInit),
            env,
        );
        assert.equal(streamed.status, 413);
    });

    it("does not report an initialize for other requests", async () => {
        let initialized = 0;
        await handleMcpRequest(post(toolsList(1)), env, { onInitialize: () => initialized++ });
        assert.equal(initialized, 0);
    });
});

// --- 2026-07-28 (the current MCP revision) ---

const MODERN = "2026-07-28";

function modernPost(
    method: string,
    params: Record<string, unknown> = {},
    options: { id?: number; headers?: Record<string, string>; version?: string } = {},
): Request {
    const version = options.version ?? MODERN;
    const headers: Record<string, string> = {
        "MCP-Protocol-Version": version,
        "Mcp-Method": method,
        ...(method === "tools/call" ? { "Mcp-Name": String(params.name) } : {}),
        ...options.headers,
    };
    return post(
        {
            jsonrpc: "2.0",
            id: options.id ?? 1,
            method,
            params: {
                ...params,
                _meta: {
                    "io.modelcontextprotocol/protocolVersion": version,
                    "io.modelcontextprotocol/clientInfo": { name: "modern-client", version: "2.0" },
                    "io.modelcontextprotocol/clientCapabilities": {},
                },
            },
        },
        headers,
    );
}

describe("2026-07-28 MCP endpoint", () => {
    it("serves a real 2026-07-28 client: discover, list tools, call a tool", async () => {
        const calls: ConnectorCallInfo[] = [];
        const connections: McpClientInfo[] = [];
        const named: McpClientInfo[] = [];

        const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
            fetch: async (input, init) =>
                handleMcpRequest(new Request(input as string | URL, init as RequestInit), env, {
                    onCall: (info) => calls.push(info),
                    onInitialize: (client) => connections.push(client),
                    onClientInfo: (client) => named.push(client),
                }),
        });
        const client = new Client(
            { name: "modern-test", version: "1.0.0" },
            { versionNegotiation: { mode: { pin: MODERN } } },
        );
        await client.connect(transport);
        assert.equal(client.getNegotiatedProtocolVersion(), MODERN);

        const { tools } = await client.listTools();
        assert.equal(tools.length, CONNECTOR_TOOLS.length);

        const result = await client.callTool({ name: "list_formats", arguments: {} });
        assert.equal(result.isError, undefined);
        assert.ok((result.structuredContent as { formats: unknown[] }).formats.length > 0);

        assert.deepEqual(
            calls.map((call) => [call.tool, call.success]),
            [["list_formats", true]],
        );
        // server/discover counts as the connection; every request names the client.
        assert.deepEqual(connections, [{ name: "modern-test", version: "1.0.0" }]);
        assert.equal(named.length, 3);
        await client.close();
    });

    it("negotiates 2026-07-28 with a client that probes before choosing", async () => {
        const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
            fetch: async (input, init) =>
                handleMcpRequest(new Request(input as string | URL, init as RequestInit), env),
        });
        const client = new Client(
            { name: "auto-test", version: "1.0.0" },
            { versionNegotiation: { mode: "auto" } },
        );
        await client.connect(transport);
        assert.equal(client.getNegotiatedProtocolVersion(), MODERN);
        await client.close();
    });

    it("advertises its versions and identity from server/discover", async () => {
        const response = await handleMcpRequest(modernPost("server/discover"), env);
        assert.equal(response.status, 200);
        assert.match(response.headers.get("Content-Type") ?? "", /^application\/json/);
        assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
        const { result } = (await response.json()) as {
            result: {
                supportedVersions: string[];
                capabilities: { tools?: { listChanged?: boolean } };
                serverInfo?: { name: string };
                ttlMs: number;
                cacheScope: string;
            };
        };
        assert.ok(result.supportedVersions.includes(MODERN));
        assert.equal(result.capabilities.tools?.listChanged, false);
        assert.equal(result.ttlMs, LIST_CACHE_TTL_MS);
        assert.equal(result.cacheScope, "public");
    });

    it("marks tools/list cacheable and identifies the server on each result", async () => {
        const response = await handleMcpRequest(modernPost("tools/list"), env);
        assert.equal(response.status, 200);
        const { result } = (await response.json()) as {
            result: {
                tools: { name: string }[];
                resultType: string;
                ttlMs: number;
                cacheScope: string;
                _meta: Record<string, { name: string }>;
            };
        };
        assert.deepEqual(
            result.tools.map((tool) => tool.name),
            CONNECTOR_TOOLS.map((tool) => tool.name),
            "tools are listed in a fixed order",
        );
        assert.equal(result.resultType, "complete");
        assert.equal(result.ttlMs, LIST_CACHE_TTL_MS);
        assert.equal(result.cacheScope, "public");
        assert.equal(result._meta["io.modelcontextprotocol/serverInfo"].name, "vgc-teambuilder");
    });

    it("answers a tool call without any handshake or session", async () => {
        const response = await handleMcpRequest(
            modernPost("tools/call", {
                name: "lookup_pokemon",
                arguments: { pokemon: "Garchomp" },
            }),
            env,
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("mcp-session-id"), null);
        const { result } = (await response.json()) as {
            result: { resultType: string; structuredContent: { name: string } };
        };
        assert.equal(result.resultType, "complete");
        assert.equal(result.structuredContent.name, "Garchomp");
    });

    it("rejects a request whose headers disagree with its body", async () => {
        const response = await handleMcpRequest(
            modernPost(
                "tools/call",
                { name: "lookup_pokemon", arguments: { pokemon: "Garchomp" } },
                { headers: { "Mcp-Name": "validate_team" } },
            ),
            env,
        );
        assert.equal(response.status, 400);
        const body = (await response.json()) as { error: { code: number } };
        assert.equal(body.error.code, -32020);
    });

    it("rejects a request that omits a required header", async () => {
        const request = modernPost("tools/list");
        request.headers.delete("Mcp-Method");
        const response = await handleMcpRequest(request, env);
        assert.equal(response.status, 400);
        const body = (await response.json()) as { error: { code: number } };
        assert.equal(body.error.code, -32020);
    });

    it("names its supported versions when asked for one it does not serve", async () => {
        const response = await handleMcpRequest(
            modernPost("tools/list", {}, { version: "2099-01-01" }),
            env,
        );
        const body = (await response.json()) as {
            error: { code: number; data?: { supported?: string[] } };
        };
        assert.equal(body.error.code, -32022);
        assert.ok(body.error.data?.supported?.includes(MODERN));
    });

    it("ends a subscriptions/listen request at once, granting nothing", async () => {
        // Nothing here changes at runtime, so no notification types are offered.
        // The stream must finish rather than hold the Worker open.
        const response = await handleMcpRequest(
            modernPost("subscriptions/listen", { notifications: { toolsListChanged: true } }),
            env,
        );
        assert.equal(response.status, 200);
        const text = await Promise.race([
            response.text(),
            new Promise<string>((_, reject) =>
                setTimeout(() => reject(new Error("listen stream stayed open")), 2000),
            ),
        ]);
        assert.match(text, /"notifications":\{\}/, "acknowledges with no subscriptions");
        assert.match(text, /"resultType":"complete"/);
    });

    it("still serves a 2025-era client statelessly with plain JSON", async () => {
        const response = await handleMcpRequest(
            post({
                jsonrpc: "2.0",
                id: 1,
                method: "initialize",
                params: {
                    protocolVersion: "2025-11-25",
                    capabilities: {},
                    clientInfo: { name: "legacy-client", version: "1.0" },
                },
            }),
            env,
        );
        assert.equal(response.status, 200);
        assert.match(response.headers.get("Content-Type") ?? "", /^application\/json/);
        assert.equal(response.headers.get("mcp-session-id"), null);
        const { result } = (await response.json()) as {
            result: {
                protocolVersion: string;
                capabilities: { tools?: { listChanged?: boolean } };
            };
        };
        assert.equal(result.protocolVersion, "2025-11-25");
        assert.equal(result.capabilities.tools?.listChanged, false);
    });
});

// --- MCP Apps views (src/connector/views) ---

describe("MCP Apps views", () => {
    const viewsOn = { MCP_APPS: "on" } as Env;
    // Each tool with a view, and the view it links to.
    const VIEWS: Record<string, string> = {
        analyze_team_types: "type-chart",
        plan_matchup: "matchup",
        compare_speed: "speed-ladder",
        calculate_damage: "damage-calc",
        get_usage_trend: "usage-trend",
    };
    // Each view's URI in the first production rollout (4c1e726).
    const FORMER_VIEW_URIS = [
        "ui://vgc-teambuilder/damage-calc-5813070f7e37.html",
        "ui://vgc-teambuilder/matchup-ade3358ab2b4.html",
        "ui://vgc-teambuilder/speed-ladder-c8ea7482d352.html",
        "ui://vgc-teambuilder/type-chart-ef934edccf78.html",
        "ui://vgc-teambuilder/usage-trend-b7b25a8dceea.html",
    ];
    const viewUriPattern = (view: string) =>
        new RegExp(`^ui://vgc-teambuilder/${view}-[0-9a-f]{12}\\.html$`);

    async function connectWith(serverEnv: Env, era: "2025" | "2026") {
        const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
            fetch: async (input, init) =>
                handleMcpRequest(
                    new Request(input as string | URL, init as RequestInit),
                    serverEnv,
                ),
        });
        const client = new Client(
            { name: "apps-host", version: "1.0.0" },
            era === "2026" ? { versionNegotiation: { mode: { pin: MODERN } } } : undefined,
        );
        await client.connect(transport);
        return client;
    }

    for (const era of ["2025", "2026"] as const) {
        it(`links each tool that has a view to it and serves the views (${era}-era client)`, async () => {
            const client = await connectWith(viewsOn, era);
            const capabilities = client.getServerCapabilities() as {
                resources?: unknown;
                extensions?: Record<string, unknown>;
            };
            assert.ok(capabilities.resources, "resources are offered");
            assert.ok(capabilities.extensions?.["io.modelcontextprotocol/ui"]);

            const { tools } = await client.listTools();
            assert.equal(tools.length, CONNECTOR_TOOLS.length, "views add no model-visible tools");
            const withView = tools.filter((tool) => tool._meta?.ui);
            assert.deepEqual(withView.map((tool) => tool.name).sort(), Object.keys(VIEWS).sort());
            const uris: string[] = [];
            for (const tool of withView) {
                const uri = (tool._meta?.ui as { resourceUri: string }).resourceUri;
                assert.match(uri, viewUriPattern(VIEWS[tool.name]));
                assert.equal(tool._meta?.["ui/resourceUri"], uri);
                uris.push(uri);
            }

            const { resources } = await client.listResources();
            assert.deepEqual(resources.map((resource) => resource.uri).sort(), [...uris].sort());

            const html: string[] = [];
            for (const uri of uris) {
                const { contents } = await client.readResource({ uri });
                assert.equal(contents.length, 1);
                const view = contents[0] as {
                    mimeType: string;
                    text: string;
                    _meta?: { ui?: { csp?: unknown } };
                };
                assert.equal(view.mimeType, "text/html;profile=mcp-app");
                assert.match(view.text, /^<!doctype html>/i);
                assert.ok(view.text.length > 1000, "the view's script is inlined");
                assert.doesNotMatch(view.text, /<script[^>]+src=/, "nothing loads from outside");
                assert.deepEqual(view._meta?.ui?.csp, {
                    connectDomains: [],
                    resourceDomains: [],
                });
                // ChatGPT's app-domain key only; the standard ui.domain names a
                // host-formatted sandbox origin and stays unset.
                assert.equal(
                    (view._meta as Record<string, unknown>)["openai/widgetDomain"],
                    "https://www.pokemcp.com",
                );
                assert.equal((view._meta?.ui as { domain?: unknown }).domain, undefined);
                html.push(view.text);
            }
            assert.notEqual(html[0], html[1], "each tool gets its own view");

            // Each view's address from the first production rollout (4c1e726) still
            // serves that view's current contents, metadata included, at the
            // address asked for; the listing doesn't show those addresses.
            for (const former of FORMER_VIEW_URIS) {
                const view = /vgc-teambuilder\/([a-z-]+)-/.exec(former)?.[1] as string;
                const current = uris.find((uri) => uri.includes(`/${view}-`)) as string;
                const [old] = (await client.readResource({ uri: former })).contents;
                const [now] = (await client.readResource({ uri: current })).contents;
                assert.equal(old.uri, former);
                assert.deepEqual({ ...old, uri: "" }, { ...now, uri: "" }, former);
            }
            for (const resource of resources) {
                assert.equal(resource._meta?.["openai/widgetDomain"], "https://www.pokemcp.com");
            }
            const { resourceTemplates } = await client.listResourceTemplates();
            assert.deepEqual(
                resourceTemplates.map((template) => template.uriTemplate),
                ["ui://vgc-teambuilder/{file}"],
            );
            for (const missing of [
                "ui://vgc-teambuilder/not-a-view-000000000000.html",
                "ui://vgc-teambuilder/speed-ladder.html",
                "ui://vgc-teambuilder/speed-ladder-00000000000g.html",
                "ui://vgc-teambuilder/constructor-000000000000.html",
            ]) {
                await assert.rejects(
                    client.readResource({ uri: missing }),
                    (error: { code?: number; data?: { uri?: string } }) =>
                        error.code === -32602 && error.data?.uri === missing,
                    missing,
                );
            }

            // The tool's own answer is unchanged: text for the model, data for the view.
            const result = await client.callTool({
                name: "analyze_team_types",
                arguments: { team: ["Kingambit", "Incineroar"] },
            });
            assert.equal(result.isError, undefined);
            assert.ok((result.content as { text: string }[])[0].text.length > 0);
            assert.ok((result.structuredContent as { matchups: unknown[] }).matchups.length > 0);
            await client.close();
        });
    }

    it("caches current view reads for an hour and earlier-address reads not at all", async () => {
        const read = async (uri: string) => {
            const response = await handleMcpRequest(
                modernPost("resources/read", { uri }, { headers: { "Mcp-Name": uri } }),
                viewsOn,
            );
            assert.equal(response.status, 200, uri);
            return ((await response.json()) as { result: { ttlMs: number; cacheScope: string } })
                .result;
        };
        const listed = await handleMcpRequest(modernPost("resources/list"), viewsOn);
        const { result: list } = (await listed.json()) as {
            result: { resources: { uri: string }[]; ttlMs: number; cacheScope: string };
        };
        assert.equal(list.ttlMs, LIST_CACHE_TTL_MS);
        assert.equal(list.cacheScope, "public");
        const current = await read(list.resources[0].uri);
        assert.equal(current.ttlMs, LIST_CACHE_TTL_MS);
        assert.equal(current.cacheScope, "public");
        const former = await read(FORMER_VIEW_URIS[0]);
        assert.equal(former.ttlMs, 0);
        const templates = await handleMcpRequest(modernPost("resources/templates/list"), viewsOn);
        const { result: templateList } = (await templates.json()) as {
            result: { ttlMs: number; cacheScope: string };
        };
        assert.equal(templateList.ttlMs, LIST_CACHE_TTL_MS);
        assert.equal(templateList.cacheScope, "public");

        // With views off there are no resources at all.
        const off = await handleMcpRequest(modernPost("resources/templates/list"), {
            MCP_APPS: "off",
        } as unknown as Env);
        const { error } = (await off.json()) as { error?: { code: number } };
        assert.equal(error?.code, -32601);
    });

    for (const era of ["2025", "2026"] as const) {
        it(`serves exactly what it served before views when MCP_APPS is off (${era}-era client)`, async () => {
            // The production setting: what directory reviewers see must not change.
            const off = await connectWith({ MCP_APPS: "off" } as unknown as Env, era);
            const unset = await connectWith({} as Env, era);
            for (const client of [off, unset]) {
                const capabilities = client.getServerCapabilities() as Record<string, unknown>;
                assert.equal(capabilities.resources, undefined);
                assert.equal(capabilities.extensions, undefined);
            }
            const [offTools, unsetTools] = await Promise.all([off.listTools(), unset.listTools()]);
            assert.ok(offTools.tools.every((tool) => tool._meta?.ui === undefined));
            assert.deepEqual(offTools.tools, unsetTools.tools);
            assert.equal(offTools.tools.length, CONNECTOR_TOOLS.length);
            await Promise.all([off.close(), unset.close()]);
        });
    }
});
