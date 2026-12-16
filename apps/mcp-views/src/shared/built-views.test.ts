/**
 * The HTML the Worker actually serves (src/connector/views/view-html.ts),
 * loaded in jsdom and driven as a host would drive it. The other tests run
 * the views' source through Vitest's own Preact; this catches what only the
 * production build can break, such as the Preact source aliases in
 * vite.config.ts going out of step (the page throws before it connects).
 */
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it } from "vitest";
import { VIEW_HTML, type ViewName } from "../../../../src/connector/views/view-html.js";
import { DAMAGE_CALC_FIXTURE, DAMAGE_CALC_INPUT } from "../views/damage-calc/fixture.js";
import { MATCHUP_FIXTURE } from "../views/matchup/fixture.js";
import { SPEED_LADDER_FIXTURE, SPEED_LADDER_INPUT } from "../views/speed-ladder/fixture.js";
import { TYPE_CHART_FIXTURE } from "../views/type-chart/fixture.js";
import { USAGE_TREND_FIXTURE } from "../views/usage-trend/fixture.js";
import { PROTOCOL_VERSION } from "./host.js";

const CASES: Record<ViewName, { result: unknown; input: Record<string, unknown>; shows: RegExp }> =
    {
        "damage-calc": {
            result: DAMAGE_CALC_FIXTURE,
            input: DAMAGE_CALC_INPUT,
            shows: /Earthquake vs Kingambit/,
        },
        matchup: { result: MATCHUP_FIXTURE, input: {}, shows: /Your team has no answer/ },
        "speed-ladder": {
            result: SPEED_LADDER_FIXTURE,
            input: SPEED_LADDER_INPUT,
            shows: /moves first/,
        },
        "type-chart": { result: TYPE_CHART_FIXTURE, input: {}, shows: /shared weaknesses/ },
        "usage-trend": { result: USAGE_TREND_FIXTURE, input: {}, shows: /of teams/ },
    };

async function waitFor(check: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 100; i++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Timed out waiting for ${what}`);
}

/** Load a built view as the top window, catching what it posts to its "parent" (itself). */
function load(html: string) {
    const sent: Record<string, unknown>[] = [];
    const errors: string[] = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", (error) => errors.push(error.message));
    virtualConsole.on("error", (...args) => errors.push(args.map(String).join(" ")));
    // jsdom runs only classic scripts. The inlined bundle has no imports, so it runs as one,
    // moved to the end of <body> to keep a module script's timing (after the page is parsed).
    const match = html.match(/<script type="module" crossorigin>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const classic = html
        .replace(match?.[0] ?? "", "")
        .replace("</body>", () => `<script>${match?.[1]}</script></body>`);
    const dom = new JSDOM(classic, {
        runScripts: "dangerously",
        pretendToBeVisual: true,
        virtualConsole,
        beforeParse(window) {
            window.postMessage = (message: unknown) => {
                sent.push(message as Record<string, unknown>);
            };
        },
    });
    const { window } = dom;
    const deliver = (data: unknown) =>
        window.dispatchEvent(
            // jsdom's window type isn't the DOM lib's Window, but it is what the view compares.
            new window.MessageEvent("message", { data, source: window as unknown as Window }),
        );
    return { window, sent, errors, deliver };
}

describe("built views", () => {
    for (const [name, { result, input, shows }] of Object.entries(CASES)) {
        it(`${name} connects, renders a tool result and keeps host styles to CSS variables`, async () => {
            const { window, sent, errors, deliver } = load(VIEW_HTML[name as ViewName].html);
            await waitFor(
                () => sent.some((message) => message.method === "ui/initialize"),
                "ui/initialize",
            );
            const initialize = sent.find((message) => message.method === "ui/initialize");
            expect(initialize?.params).toMatchObject({ protocolVersion: PROTOCOL_VERSION });

            deliver({
                jsonrpc: "2.0",
                id: initialize?.id,
                result: {
                    protocolVersion: PROTOCOL_VERSION,
                    hostInfo: { name: "test host", version: "1" },
                    hostCapabilities: {},
                    hostContext: {
                        theme: "dark",
                        styles: { variables: { "--color-text-primary": "#eee", display: "none" } },
                    },
                },
            });
            await waitFor(
                () => sent.some((message) => message.method === "ui/notifications/initialized"),
                "initialized",
            );
            deliver({
                jsonrpc: "2.0",
                method: "ui/notifications/tool-input",
                params: { arguments: input },
            });
            deliver({
                jsonrpc: "2.0",
                method: "ui/notifications/tool-result",
                params: { content: [{ type: "text", text: "text answer" }], structuredContent: result },
            });
            await waitFor(() => shows.test(window.document.body.textContent ?? ""), String(shows));

            const root = window.document.documentElement;
            expect(root.getAttribute("data-theme")).toBe("dark");
            expect(root.style.getPropertyValue("--color-text-primary")).toBe("#eee");
            expect(root.style.display).toBe("");
            expect(errors).toEqual([]);
            window.close();
        });
    }
});
