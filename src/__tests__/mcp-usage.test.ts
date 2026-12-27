/**
 * Tests for usage recording around the MCP endpoint (src/mcp-usage.ts): what
 * is written for a connection, a tool call and a failed request, and that
 * nothing a user typed is ever in it.
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { z } from "zod";
import { classifyClient, cleanClientLabel, userAgentProduct } from "../connector/client.js";
import { CONNECTOR_TOOLS } from "../connector/tools.js";
import { recordRateLimited, serveMcp } from "../mcp-usage.js";

interface DataPoint {
    indexes: string[];
    blobs: string[];
    doubles: number[];
}

function recorder() {
    const points: DataPoint[] = [];
    const env = {
        ANALYTICS: { writeDataPoint: (point: DataPoint) => points.push(point) },
    } as unknown as Env;
    const of = (event: string) => points.filter((point) => point.indexes[0] === event);
    return { env, points, of };
}

const URL_MCP = "https://api.pokemcp.com/mcp";

function post(body: unknown, userAgent = "test-agent/1.0"): Request {
    return new Request(URL_MCP, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "User-Agent": userAgent,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
    });
}

const initialize = (name: string, version = "1.2.3") => ({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name, version },
    },
});

describe("client classification", () => {
    it("recognises the two assistants from the client name or the User-Agent", () => {
        assert.equal(classifyClient("claude-ai", null), "claude");
        assert.equal(classifyClient("Anthropic/Toolbox", null), "claude");
        assert.equal(classifyClient("openai-mcp", null), "chatgpt");
        assert.equal(classifyClient("openai-mcp Codex", "openai-mcp"), "codex");
        assert.equal(classifyClient("codex-mcp-client", null), "codex");
        assert.equal(classifyClient(null, "codex-mcp-client/0.171.0"), "codex");
        assert.equal(classifyClient(null, "ChatGPT-User/1.0"), "chatgpt");
        assert.equal(classifyClient("some-client", "Claude-User"), "claude");
        assert.equal(classifyClient("mcp-inspector", "node"), "other");
        assert.equal(classifyClient(undefined, undefined), "other");
    });

    it("recognises Muse and Gemini", () => {
        assert.equal(classifyClient("muse-custom-connector", "Mozilla/5.0"), "muse");
        assert.equal(classifyClient(null, "muse-custom-connector/1.0"), "muse");
        assert.equal(classifyClient(null, "Muse-PokeMCP-Client/1.0"), "muse");
        assert.equal(classifyClient("Gemini", "Google"), "google");
        // A tool call carries only the User-Agent.
        assert.equal(classifyClient(null, "Google"), "google");
    });

    it("sets directories and uptime checks apart from people's assistants", () => {
        for (const [name, userAgent] of [
            ["hostedmcp-liveness", "HostedMCPBot/1.0"],
            ["mcpbeat", "mcpbeat"],
            ["glimind-probe", "SentinelOracle"],
            ["codexguild-catalog-review", "node"],
            [null, "Googlebot/2.1"],
            [null, "Google-Extended"],
            [null, "Google-InspectionTool/1.0"],
        ] as [string | null, string][]) {
            assert.equal(classifyClient(name, userAgent), "monitor", `${name} ${userAgent}`);
        }
        // Ordinary clients and an assistant's own check stay where they belong.
        assert.equal(classifyClient("museum-guide", "node"), "other");
        assert.equal(classifyClient("coda-agent-runtime", "coda-agent-runtime"), "other");
        assert.equal(classifyClient("mcp", "python-httpx/0.27.0"), "other");
        assert.equal(classifyClient("claude-code-health", "node"), "claude");
    });

    it("prefers the client name over the User-Agent", () => {
        assert.equal(classifyClient("openai-mcp", "claude-proxy"), "chatgpt");
    });

    it("keeps only the product from a User-Agent", () => {
        assert.equal(userAgentProduct("python-httpx/0.27.0"), "python-httpx");
        assert.equal(userAgentProduct("Mozilla/5.0 (Macintosh; Intel Mac OS X)"), "Mozilla");
        assert.equal(userAgentProduct(null), "");
    });

    it("strips anything unexpected from a reported client name", () => {
        assert.equal(cleanClientLabel("claude-ai"), "claude-ai");
        assert.equal(cleanClientLabel("<script>alert(1)</script>"), "scriptalert1/script");
        assert.equal(cleanClientLabel("x".repeat(200)).length, 60);
    });
});

describe("usage recording", () => {
    it("records a connection with the assistant that opened it", async () => {
        const { env, of } = recorder();
        const response = await serveMcp(post(initialize("claude-ai"), "Claude-User/1.0"), env);
        assert.equal(response.status, 200);

        const [connection] = of("session");
        assert.equal(connection.blobs[0], "connect");
        assert.match(connection.blobs[1], /^[0-9a-f-]{36}$/, "a random id, not a client value");
        assert.deepEqual(connection.blobs.slice(4), [
            "claude-ai",
            "1.2.3",
            "claude",
            "Claude-User",
        ]);

        const [request] = of("mcp_request");
        assert.deepEqual(request.blobs, ["initialize", "200", "claude"]);
        assert.ok(request.doubles[0] >= 0);
    });

    it("records a tool call with its outcome and the assistant, but not its arguments", async () => {
        const { env, points, of } = recorder();
        await serveMcp(
            post(
                {
                    jsonrpc: "2.0",
                    id: 2,
                    method: "tools/call",
                    params: { name: "lookup_pokemon", arguments: { pokemon: "Garchomp" } },
                },
                "openai-mcp/1.0.0",
            ),
            env,
        );

        const [call] = of("tool_call");
        assert.deepEqual(call.blobs, ["lookup_pokemon", "", "1", "", "mcp", "chatgpt", ""]);
        assert.deepEqual(of("mcp_request")[0].blobs, ["tools/call", "200", "chatgpt"]);
        assert.doesNotMatch(JSON.stringify(points), /Garchomp/i);
    });

    it("attributes a 2026-07-28 tool call to the client it names, not its User-Agent", async () => {
        const { env, points, of } = recorder();
        const request = post(
            {
                jsonrpc: "2.0",
                id: 4,
                method: "tools/call",
                params: {
                    name: "lookup_pokemon",
                    arguments: { pokemon: "Garchomp" },
                    _meta: {
                        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                        "io.modelcontextprotocol/clientInfo": { name: "claude-ai", version: "1" },
                        "io.modelcontextprotocol/clientCapabilities": {},
                    },
                },
            },
            "node",
        );
        request.headers.set("MCP-Protocol-Version", "2026-07-28");
        request.headers.set("Mcp-Method", "tools/call");
        request.headers.set("Mcp-Name", "lookup_pokemon");
        const response = await serveMcp(request, env);
        assert.equal(response.status, 200);

        assert.deepEqual(of("tool_call")[0].blobs, [
            "lookup_pokemon",
            "",
            "1",
            "",
            "mcp",
            "claude",
            "",
        ]);
        assert.deepEqual(of("mcp_request")[0].blobs, ["tools/call", "200", "claude"]);
        assert.equal(of("session").length, 0, "a tool call is not a new connection");
        assert.doesNotMatch(JSON.stringify(points), /Garchomp/i);
    });

    it("records a failed tool call as a failure", async () => {
        const { env, of } = recorder();
        await serveMcp(
            post({
                jsonrpc: "2.0",
                id: 3,
                method: "tools/call",
                params: { name: "lookup_pokemon", arguments: { pokemon: "Notapokemonatall" } },
            }),
            env,
        );
        assert.equal(of("tool_call")[0].blobs[2], "0");
        assert.equal(of("tool_call")[0].blobs[6], "unknown_pokemon", "records why, not what");
    });

    it("tells a gap in our data from a name that doesn't exist", async () => {
        const reasonFor = async (team: string[]) => {
            const { env, of } = recorder();
            await serveMcp(
                post({
                    jsonrpc: "2.0",
                    id: 5,
                    method: "tools/call",
                    params: { name: "analyze_team_types", arguments: { team } },
                }),
                env,
            );
            return of("tool_call")[0].blobs[6];
        };
        // Every Mega the registry knows has types now; a newly listed one without them would be
        // a data_gap. Mega-shaped, but no such Mega exists:
        assert.equal(await reasonFor(["Charizard-Mega-Z"]), "unknown_pokemon");
    });

    it("tags probes and buckets bad protocol headers without retaining their values", async () => {
        const { env, of } = recorder();
        const bad = post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
        bad.headers.set("MCP-Protocol-Version", "private-value");
        const response = await serveMcp(bad, env);
        assert.equal(response.status, 400);
        assert.ok(await response.text());
        assert.match(of("mcp_request")[0].blobs[3], /^other\/(other|-\d+)$/);
        await serveMcp(
            post(
                {
                    jsonrpc: "2.0",
                    id: 2,
                    method: "tools/call",
                    params: { name: "list_formats", arguments: {} },
                },
                "pokeMCP-probe/1",
            ),
            env,
        );
        assert.equal(of("tool_call")[0].blobs[7], "probe");
        assert.equal(of("mcp_request")[1].blobs[4], "probe");
    });

    it("records requests that never reach a tool", async () => {
        const { env, of } = recorder();
        await serveMcp(post("{not json"), env);
        await serveMcp(new Request(URL_MCP, { method: "GET" }), env);
        await serveMcp(post({ jsonrpc: "2.0", id: 9, method: "resources/made-up-name" }), env);

        assert.deepEqual(
            of("mcp_request").map((point) => point.blobs.slice(0, 2)),
            [
                ["invalid", "400"],
                ["http_get", "405"],
                ["other", "200"],
            ],
        );
    });

    it("records calls the SDK refuses, without anything the caller sent", async () => {
        const { env, points, of } = recorder();
        const call = (name: string, args: unknown) =>
            serveMcp(
                post({
                    jsonrpc: "2.0",
                    id: 6,
                    method: "tools/call",
                    params: { name, arguments: args },
                }),
                env,
            );
        await call("lookup_pokemon", {});
        await call("calculate_damage", {
            attacker: { pokemon: "Garchomp", secretkey: 1 },
            defender: { pokemon: "Incineroar" },
            move: "Earthquake",
        });
        await call("calculate_damage", {
            attacker: { pokemon: "Garchomp", boosts: { "secret note": "x" } },
            defender: { pokemon: "Incineroar" },
            move: "Earthquake",
        });
        await call("secret_tool", {});
        assert.deepEqual(
            of("tool_call").map(({ blobs }) => [blobs[0], blobs[2], blobs[6], blobs[8]]),
            [
                ["lookup_pokemon", "0", "invalid_arguments", "pokemon:invalid_type"],
                ["calculate_damage", "0", "invalid_arguments", "attacker:unrecognized_keys"],
                ["calculate_damage", "0", "invalid_arguments", "attacker.boosts:unrecognized_keys"],
                ["", "0", "unknown_tool", undefined],
            ],
        );
        assert.equal(of("tool_call")[0].blobs[7], "", "not tagged as a probe");
        assert.doesNotMatch(JSON.stringify(points), /secret|Garchomp/i);
    });

    it("has no tool input that takes free-form keys, which a refusal's detail would repeat", () => {
        const open = CONNECTOR_TOOLS.filter(({ inputSchema }) =>
            /"additionalProperties":(?!false)|"patternProperties"/.test(
                JSON.stringify(z.toJSONSchema(z.object(inputSchema), { io: "input" })),
            ),
        );
        assert.deepEqual(
            open.map(({ name }) => name),
            [],
        );
        const record = z.object({ any: z.record(z.string(), z.number()) });
        assert.match(JSON.stringify(z.toJSONSchema(record)), /"additionalProperties":(?!false)/);
    });

    it("counts each call of a batch, and only refusals that were about the call", async () => {
        const { env, of } = recorder();
        const call = (id: number, args: unknown, name = "lookup_pokemon") => ({
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: { name, arguments: args },
        });
        await serveMcp(
            post([call(1, { pokemon: "Garchomp" }), call(2, {}), call(3, { pokemon: "Nope" })]),
            env,
        );
        assert.deepEqual(
            of("tool_call").map(({ blobs }) => [blobs[2], blobs[6]]),
            [
                ["1", ""],
                ["0", "unknown_pokemon"],
                ["0", "invalid_arguments"],
            ],
        );

        // Turned away for its headers: the request's own row says so.
        const refused = post(call(4, { pokemon: "Garchomp" }));
        refused.headers.set("Accept", "text/html");
        assert.equal((await serveMcp(refused, env)).status, 406);
        assert.equal(of("tool_call").length, 3);

        // The same on the 2026-07-28 revision, which answers with the call's own id.
        const modern = (id: number, name: string, header: string) => {
            const message = call(id, {}, name);
            const params = {
                ...message.params,
                _meta: {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientInfo": { name: "claude-ai", version: "1" },
                    "io.modelcontextprotocol/clientCapabilities": {},
                },
            };
            const request = post({ ...message, params });
            request.headers.set("MCP-Protocol-Version", "2026-07-28");
            request.headers.set("Mcp-Method", "tools/call");
            request.headers.set("Mcp-Name", header);
            return request;
        };
        const mismatch = await serveMcp(modern(6, "lookup_pokemon", "list_formats"), env);
        assert.equal(mismatch.status, 400);
        assert.equal(of("tool_call").length, 3);
        await serveMcp(modern(8, "lookup_pokemon", "lookup_pokemon"), env);
        assert.equal(of("tool_call").pop()?.blobs[8], "pokemon:invalid_type");
        const unknown = await serveMcp(modern(7, "no_such_tool", "no_such_tool"), env);
        assert.equal(unknown.status, 200);
        assert.equal(of("tool_call").pop()?.blobs[6], "unknown_tool");

        const off = { ...env, TOURNAMENT_TOOL: "off" } as unknown as Env;
        await serveMcp(post(call(5, {}, "get_tournament_teams")), off);
        assert.equal(of("tool_call").pop()?.blobs[6], "unknown_tool", "withdrawn");
    });

    it("answers, and records the rest, when a row can't be written", async () => {
        const { env, of } = recorder();
        const { ANALYTICS } = env as unknown as {
            ANALYTICS: { writeDataPoint: (point: DataPoint) => void };
        };
        const write = ANALYTICS.writeDataPoint;
        ANALYTICS.writeDataPoint = (point) => {
            if (point.indexes[0] === "session") throw new Error("Analytics is down");
            write(point);
        };
        assert.equal((await serveMcp(post(initialize("claude-ai")), env)).status, 200);
        assert.equal(of("mcp_request").length, 1);
    });

    it("times the whole answer after sending it, and numbers the isolate's requests", async () => {
        const { env, points, of } = recorder();
        const pending: Promise<unknown>[] = [];
        const ctx = { waitUntil: (work: Promise<unknown>) => void pending.push(work) };
        const message = {
            jsonrpc: "2.0",
            id: 7,
            method: "tools/call",
            params: { name: "lookup_pokemon", arguments: { pokemon: "Garchomp" } },
        };
        await serveMcp(post(message), env, ctx);
        assert.equal(points.length, 0, "nothing holds the answer up");
        await serveMcp(post(message), env, ctx);
        await Promise.all(pending);
        const [first, second] = of("tool_call").map((point) => point.doubles);
        assert.equal(first.length, 3);
        assert.ok(first[1] >= first[0]);
        assert.equal(second[2], first[2] + 1);
        assert.equal(of("mcp_request")[0].doubles.length, 3);
    });

    it("does not record browser preflights", async () => {
        const { env, points } = recorder();
        await serveMcp(new Request(URL_MCP, { method: "OPTIONS" }), env);
        assert.equal(points.length, 0);
    });

    it("records a rate-limited request", () => {
        const { env, of } = recorder();
        recordRateLimited(post({}, "ChatGPT-User"), env);
        assert.deepEqual(of("mcp_request")[0].blobs, ["rate_limited", "429", "chatgpt"]);
    });

    it("keeps working when the analytics binding is missing", async () => {
        const response = await serveMcp(post(initialize("claude-ai")), {} as Env);
        assert.equal(response.status, 200);
    });
});
