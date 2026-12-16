/**
 * A Worker's clock reads the Unix epoch while its global scope runs, and
 * starts moving only once a request arrives. Anything computed at module
 * scope from today's date therefore sees 1970. Until December 2026 the server
 * instructions and six tools' `format` descriptions were built that way and
 * told every client that Regulation M-A (ended June 2026) was in effect.
 *
 * Text a client keeps must not name a date-dependent regulation at all: the
 * instructions are held for a whole connection and `server/discover` and
 * `tools/list` are publicly cached, so a name would go stale at a changeover.
 * `list_formats` names the defaults live.
 *
 * This file loads the connector with the clock at the epoch, as a Worker
 * would. `node --test` runs each file in its own process, so these imports
 * are the first.
 */
import { strict as assert } from "node:assert";
import { after, before, describe, it, mock } from "node:test";

type Http = typeof import("../connector/http.js");
type Tools = typeof import("../connector/tools.js");
let http: Http;
let tools: Tools;

before(async () => {
    mock.timers.enable({ apis: ["Date"], now: 0 });
    assert.equal(new Date().getUTCFullYear(), 1970);
    http = await import("../connector/http.js");
    tools = await import("../connector/tools.js");
    mock.timers.reset();
});

after(() => mock.timers.reset());

const REGULATION_NAME = /champions-reg[a-z]{2}|Regulation M-[A-Z]/;

describe("connector loaded with a Worker's startup clock", () => {
    it("names no regulation in a legality or calculation tool's format description", () => {
        const described = tools.CONNECTOR_TOOLS.flatMap((tool) => {
            const format = (tool.inputSchema as Record<string, { description?: string }>).format;
            return format?.description?.includes("regulation in effect")
                ? [[tool.name, format.description] as const]
                : [];
        });
        assert.ok(described.length > 5, "tools with a date-dependent default were found");
        for (const [name, description] of described) {
            assert.doesNotMatch(description, REGULATION_NAME, name);
        }
    });

    it("serves instructions that name no regulation and point to list_formats", async () => {
        const response = await http.handleMcpRequest(
            new Request("https://api.pokemcp.com/mcp", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Accept: "application/json, text/event-stream",
                },
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method: "initialize",
                    params: {
                        protocolVersion: "2025-06-18",
                        capabilities: {},
                        clientInfo: { name: "startup-clock-test", version: "0" },
                    },
                }),
            }),
            {} as Env,
        );
        const body = (await response.json()) as { result?: { instructions?: string } };
        const instructions = body.result?.instructions ?? "";
        assert.match(instructions, /list_formats names both/);
        assert.doesNotMatch(instructions, REGULATION_NAME);
    });
});
