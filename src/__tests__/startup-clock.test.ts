/**
 * A Worker's clock reads the Unix epoch while its global scope runs, and
 * starts moving only once a request arrives. Anything computed at module
 * scope from today's date therefore sees 1970. Until December 2026 the server
 * instructions and six tools' `format` descriptions were built that way and
 * told every client that Regulation M-A (ended June 2026) was in effect.
 *
 * This file loads the connector with the clock at the epoch, as a Worker
 * would, and checks that nothing it advertises names a regulation from that
 * date. `node --test` runs each file in its own process, so these imports are
 * the first.
 */
import { strict as assert } from "node:assert";
import { after, before, describe, it, mock } from "node:test";

type Tools = typeof import("../connector/tools.js");
let tools: Tools;

before(async () => {
    mock.timers.enable({ apis: ["Date"], now: 0 });
    assert.equal(new Date().getUTCFullYear(), 1970);
    tools = await import("../connector/tools.js");
    mock.timers.reset();
});

after(() => mock.timers.reset());

describe("connector loaded with a Worker's startup clock", () => {
    it("names no regulation in a legality or calculation tool's format description", () => {
        const described = tools.CONNECTOR_TOOLS.flatMap((tool) => {
            const format = (tool.inputSchema as Record<string, { description?: string }>).format;
            return format?.description ? [[tool.name, format.description] as const] : [];
        });
        assert.ok(described.length > 5, "tools with a format input were found");
        for (const [name, description] of described) {
            assert.doesNotMatch(description, /Regulation M-A|champions-regma/, name);
        }
    });

    it("builds the instructions from the request's date, not the load's", () => {
        const text = tools.connectorInstructions();
        assert.doesNotMatch(text, /champions-regma, the regulation in effect/);
        assert.match(
            tools.connectorInstructions("2026-12-16"),
            /champions-regmd, the regulation in effect/,
        );
        assert.match(
            tools.connectorInstructions("2026-07-01"),
            /champions-regmb, the regulation in effect/,
        );
    });
});
