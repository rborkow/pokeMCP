/**
 * HostConnection against the MCP Apps SDK's own host side (AppBridge from
 * @modelcontextprotocol/ext-apps, a dev dependency only). AppBridge checks
 * every message against the protocol's schemas, so a wrong method name,
 * field or version fails here before it reaches a real host.
 */
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";
import { afterEach, describe, expect, it } from "vitest";
import { type Channel, HostConnection, PROTOCOL_VERSION } from "./host.js";

/** Wire a view-side Channel to a host-side transport, both asynchronous like postMessage. */
function connectPair() {
    let toView: ((message: unknown) => void) | undefined;
    const hostTransport = {
        onmessage: undefined as ((message: unknown) => void) | undefined,
        onclose: undefined as (() => void) | undefined,
        onerror: undefined as ((error: Error) => void) | undefined,
        async start() {},
        async send(message: unknown) {
            const copy = structuredClone(message);
            setTimeout(() => toView?.(copy), 0);
        },
        async close() {
            hostTransport.onclose?.();
        },
    };
    const channel: Channel = {
        post(message) {
            const copy = structuredClone(message);
            setTimeout(() => hostTransport.onmessage?.(copy), 0);
        },
        listen(receive) {
            toView = receive;
            return () => {
                toView = undefined;
            };
        },
    };
    return { channel, hostTransport };
}

// Hosts may send a subset of the style variables; the SDK's type lists them all.
const HOST_CONTEXT = {
    theme: "dark",
    styles: { variables: { "--color-text-primary": "#eee" } },
} as McpUiHostContext;

async function setUp(hostCapabilities: Record<string, unknown> = {}) {
    const { channel, hostTransport } = connectPair();
    const bridge = new AppBridge(null, { name: "test host", version: "1.0.0" }, hostCapabilities, {
        hostContext: HOST_CONTEXT,
    });
    const initialized = new Promise<void>((resolve) => {
        bridge.oninitialized = () => resolve();
    });
    // biome-ignore lint/suspicious/noExplicitAny: a structural stand-in for the SDK's Transport.
    await bridge.connect(hostTransport as any);
    const view = new HostConnection({ name: "test view", version: "1.0.0" }, channel, {
        autoResize: false,
    });
    return { bridge, view, initialized };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
});

describe("HostConnection with the SDK's AppBridge", () => {
    it("completes the handshake and keeps the host's capabilities and context", async () => {
        const { bridge, view, initialized } = await setUp({ serverTools: {} });
        cleanup = () => bridge.close();
        await view.connect();
        await initialized;
        expect(bridge.getAppVersion()).toEqual({ name: "test view", version: "1.0.0" });
        expect(view.getHostCapabilities()).toEqual({ serverTools: {} });
        expect(view.getHostContext()).toEqual(HOST_CONTEXT);
        expect(PROTOCOL_VERSION).toBe("2026-01-26");
    });

    it("receives the tool input and result, and merges host context changes", async () => {
        const { bridge, view } = await setUp();
        cleanup = () => bridge.close();
        const inputs: unknown[] = [];
        const results: unknown[] = [];
        const changes: unknown[] = [];
        view.ontoolinput = (input) => inputs.push(input);
        view.ontoolresult = (result) => results.push(result);
        view.onhostcontextchanged = (changed) => changes.push(changed);
        await view.connect();

        await bridge.sendToolInput({ arguments: { pokemon: ["Garchomp"] } });
        await bridge.sendToolResult({
            content: [{ type: "text", text: "done" }],
            structuredContent: { order: [] },
        });
        bridge.setHostContext({ ...HOST_CONTEXT, theme: "light" });
        await flush();

        expect(inputs).toEqual([{ arguments: { pokemon: ["Garchomp"] } }]);
        expect(results).toEqual([
            { content: [{ type: "text", text: "done" }], structuredContent: { order: [] } },
        ]);
        expect(changes).toEqual([{ theme: "light" }]);
        expect(view.getHostContext()?.theme).toBe("light");
        expect(view.getHostContext()?.styles).toEqual(HOST_CONTEXT.styles);
    });

    it("calls a server tool through the host and returns its result", async () => {
        const { bridge, view } = await setUp({ serverTools: {} });
        cleanup = () => bridge.close();
        const calls: unknown[] = [];
        bridge.oncalltool = async (params) => {
            calls.push(params);
            return { content: [{ type: "text", text: "42%" }], structuredContent: { percent: 42 } };
        };
        await view.connect();

        const result = await view.callServerTool({
            name: "calculate_damage",
            arguments: { move: "Earthquake" },
        });
        expect(calls).toEqual([{ name: "calculate_damage", arguments: { move: "Earthquake" } }]);
        expect(result.structuredContent).toEqual({ percent: 42 });
    });

    it("rejects when the host refuses a tool call", async () => {
        const { bridge, view } = await setUp({ serverTools: {} });
        cleanup = () => bridge.close();
        bridge.oncalltool = async () => {
            throw new Error("no such tool");
        };
        await view.connect();
        await expect(view.callServerTool({ name: "missing", arguments: {} })).rejects.toThrow(
            /no such tool/,
        );
    });

    it("updates the model context", async () => {
        const { bridge, view } = await setUp({ updateModelContext: { text: {} } });
        cleanup = () => bridge.close();
        const updates: unknown[] = [];
        bridge.onupdatemodelcontext = async (params) => {
            updates.push(params);
            return {};
        };
        await view.connect();
        await view.updateModelContext({ content: [{ type: "text", text: "Now 40%." }] });
        expect(updates).toEqual([{ content: [{ type: "text", text: "Now 40%." }] }]);
    });

    it("answers the host's ping and teardown", async () => {
        const { bridge, view } = await setUp();
        cleanup = () => bridge.close();
        await view.connect();
        await expect(bridge.teardownResource({})).resolves.toEqual({});
        await expect(bridge.request({ method: "ping" })).resolves.toEqual({});
    });

    it("refuses a host request it doesn't handle", async () => {
        const { bridge, view } = await setUp();
        cleanup = () => bridge.close();
        await view.connect();
        await expect(bridge.listTools({})).rejects.toThrow(/Method not found/);
    });

    it("ignores messages that aren't JSON-RPC", async () => {
        let receive: ((message: unknown) => void) | undefined;
        const channel: Channel = {
            post: () => {},
            listen(handler) {
                receive = handler;
                return () => {};
            },
        };
        const view = new HostConnection({ name: "v", version: "1" }, channel, {
            autoResize: false,
        });
        const results: unknown[] = [];
        view.ontoolresult = (result) => results.push(result);
        const connecting = view.connect().catch((error: Error) => error.message);
        receive?.("hello");
        receive?.({ method: "ui/notifications/tool-result", params: {} });
        receive?.({ jsonrpc: "1.0", method: "ui/notifications/tool-result", params: {} });
        receive?.({ jsonrpc: "2.0", id: 99, result: {} });
        expect(results).toEqual([]);
        view.close();
        expect(await connecting).toMatch(/closed/);
    });
});
