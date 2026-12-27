import { afterEach, describe, expect, it, vi } from "vitest";
import AdminDashboard from "@/app/admin/page";
import { render, screen, waitFor, within } from "../test-utils";

/** An Analytics Engine bucket ("YYYY-MM-DD HH:00:00", UTC) for the current 6 hours. */
function currentBucket(): string {
    const step = 6 * 3_600_000;
    const date = new Date(Math.floor(Date.now() / step) * step);
    return `${date.toISOString().slice(0, 13).replace("T", " ")}:00:00`;
}

// What the worker's admin API returns. Analytics Engine sends some numbers as
// strings, so the fixtures mix both.
const RESPONSES: Record<string, unknown> = {
    freshness: {
        regulation: "Pokémon Champions — Regulation M-D",
        rankings: {
            problem: null,
            latest: "2026-12-22",
            checkedAt: "2026-12-22T03:10:55.907Z",
        },
        ladder: { problem: "late", latest: "2026-10", checkedAt: "2026-11-05T00:00:00Z" },
        tournaments: {
            problem: "no_recent_events",
            latest: "2026-12-06",
            checkedAt: "2026-12-22T06:00:00Z",
        },
    },
    activity: {
        range: "7d",
        comparable: true,
        buckets: [
            { bucket: currentBucket(), client: "claude", calls: "180", failed: "2" },
            { bucket: currentBucket(), client: "chatgpt", calls: 60, failed: "10" },
        ],
        totals: [
            { period: "current", client: "claude", calls: "180", failed: "2" },
            { period: "current", client: "chatgpt", calls: 60, failed: "10" },
            { period: "previous", client: "claude", calls: "90", failed: 0 },
            { period: "previous", client: "chatgpt", calls: "110", failed: 0 },
        ],
    },
    tools: {
        range: "7d",
        tools: [
            { period: "current", tool: "get_pokemon_usage", client: "claude", calls: 90, failed: 2 },
            { period: "current", tool: "get_pokemon_usage", client: "chatgpt", calls: 30, failed: 10 },
            { period: "previous", tool: "get_pokemon_usage", client: "claude", calls: 60, failed: 0 },
            { period: "current", tool: "lookup_pokemon", client: "claude", calls: 90, failed: 0 },
        ],
        failures: [
            { tool: "get_pokemon_usage", reason: "no_usage", client: "chatgpt", failures: "10" },
            { tool: "get_pokemon_usage", reason: "no_usage", client: "claude", failures: 1 },
            { tool: "get_pokemon_usage", reason: "", client: "claude", failures: 1 },
        ],
    },
    waits: {
        range: "7d",
        client: null,
        total: [
            { period: "current", p50_ms: 0, p95_ms: 252 },
            { period: "previous", p50_ms: 0, p95_ms: 169 },
        ],
        tools: [
            { tool: "get_pokemon_usage", p50_ms: 142, p95_ms: 330 },
            { tool: "lookup_pokemon", p50_ms: 0, p95_ms: 0 },
        ],
    },
    clients: {
        range: "7d",
        connections: [
            { period: "current", client: "claude", connections: "40" },
            { period: "current", client: "chatgpt", connections: "21" },
            { period: "current", client: "monitor", connections: "500" },
        ],
        names: [
            {
                client: "claude",
                client_name: "claude-ai",
                user_agent: "Claude-User",
                connections: "40",
            },
        ],
    },
    performance: {
        range: "7d",
        requests: [
            { kind: "tools/call", requests: "240", errors: "0", avg_ms: 120, p50_ms: 96, p95_ms: 380 },
        ],
        statuses: [
            { status: "200", requests: "501" },
            { status: "429", requests: "2" },
        ],
    },
};

/** Requests that answer with an error, for example "tools?range=30d". */
const failing = new Set<string>();

function mockAdminApi(overrides: Record<string, unknown> = {}) {
    const requested: string[] = [];
    vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input), "https://www.pokemcp.com");
            requested.push(url.pathname.replace("/api/admin/", "") + url.search);
            const endpoint = url.pathname.split("/").pop() ?? "";
            const body = { ...RESPONSES, ...overrides }[endpoint];
            if (body === undefined || failing.has(requested.at(-1) ?? "")) {
                return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
            }
            const client = url.searchParams.get("client");
            return new Response(
                JSON.stringify(endpoint === "waits" ? { ...(body as object), client } : body),
            );
        }),
    );
    return requested;
}

async function user() {
    const { default: userEvent } = await import("@testing-library/user-event");
    return userEvent.setup();
}

/** A headline number's whole text: label, value and comparison. */
const figure = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement;

describe("admin dashboard", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        failing.clear();
    });

    it("shows Cloudflare's server time, except for one assistant, which it can't time", async () => {
        mockAdminApi({
            waits: {
                ...(RESPONSES.waits as object),
                server: [
                    { period: "current", p95_ms: 241.2, compute_p95_ms: 117.8 },
                    { period: "previous", p95_ms: 211.2, compute_p95_ms: 110.2 },
                ],
            },
        });
        render(<AdminDashboard />);
        await waitFor(() =>
            expect(figure("Server time, slowest 5%")).toHaveTextContent(
                "241 msall requests; 211 ms the period before; computing, slowest 5%: 118 ms",
            ),
        );
        await (await user()).click(screen.getByRole("button", { name: /^ChatGPT: 60 calls/ }));
        await waitFor(() =>
            expect(figure("Data wait, slowest 5%")).toHaveTextContent("252 ms169 ms"),
        );
    });

    it("puts what needs a look first, in words as well as color", async () => {
        mockAdminApi();
        render(<AdminDashboard />);

        await screen.findByText("The newest Reg M-D event is from December 6.");
        await screen.findByText("No server errors in 503 requests.");
        const items = within(screen.getByRole("list", { name: "Status" })).getAllByRole("listitem");
        expect(items.map((item) => within(item).getByRole("img").getAttribute("aria-label"))).toEqual(
            ["Needs a look", "Needs a look", "Fine", "Fine"],
        );
        expect(items[0]).toHaveTextContent(
            "The newest month is October 2026, and a later one is due.",
        );
        expect(items[3]).toHaveTextContent("Stored December 22.");
        expect(screen.getByText("2 turned away by the rate limit.")).toBeInTheDocument();
    });

    it("compares the headline numbers with the period before", async () => {
        mockAdminApi();
        render(<AdminDashboard />);

        await waitFor(() => expect(figure("Tool calls")).toHaveTextContent("240+20%"));
        expect(figure("Failed calls")).toHaveTextContent("5.0%0.0% the period before");
        // Directory checks are not people using it.
        await waitFor(() => expect(figure("Assistant connections")).toHaveTextContent("61"));
        await waitFor(() =>
            expect(figure("Data wait, slowest 5%")).toHaveTextContent("252 ms169 ms"),
        );
    });

    it("leaves comparisons out when the period before was not fully recorded", async () => {
        mockAdminApi({ activity: { ...(RESPONSES.activity as object), comparable: false } });
        render(<AdminDashboard />);

        await waitFor(() => expect(figure("Tool calls")).toHaveTextContent("240"));
        await screen.findByText("get_pokemon_usage");
        expect(screen.queryByText(/period before/)).not.toBeInTheDocument();
        expect(screen.queryByText(/%$/, { selector: "span.ml-1\\.5" })).not.toBeInTheDocument();
    });

    it("narrows the figures, tools and failures to one assistant and back", async () => {
        const requested = mockAdminApi();
        const { click } = await user();
        render(<AdminDashboard />);

        await click(await screen.findByRole("button", { name: /^ChatGPT: 60 calls, 16.7% failed/ }));
        expect(figure("Tool calls")).toHaveTextContent("60");
        expect(figure("ChatGPT connections")).toHaveTextContent("21");
        expect(screen.queryByText("lookup_pokemon")).not.toBeInTheDocument();
        expect(requested).toContain("waits?range=7d&client=chatgpt");
        const reasons = screen.getByRole("region", { name: "Why calls failed" });
        expect(within(reasons).getAllByRole("listitem")).toHaveLength(1);

        await click(screen.getByRole("button", { name: "Show everyone" }));
        expect(figure("Tool calls")).toHaveTextContent("240");
        expect(screen.getByText("lookup_pokemon")).toBeInTheDocument();
    });

    it("says why a tool's calls failed, and for whom", async () => {
        mockAdminApi();
        render(<AdminDashboard />);

        const tool = (await screen.findByText("get_pokemon_usage")).closest("details");
        expect(tool).toHaveTextContent("No usage data for it11ChatGPT 10, Claude 1");
        expect(tool).toHaveTextContent("Not recorded1Claude 1");
        // 12 of 120 calls failed.
        expect(within(tool as HTMLElement).getByRole("img", { name: "Fails often" })).toBeVisible();
        await waitFor(() => expect(tool).toHaveTextContent("142 ms330 ms"));
        // A tool that reads no stored data has no wait to show, not a 0 ms one.
        const lookup = screen.getByText("lookup_pokemon").closest("summary");
        expect(lookup).not.toHaveTextContent("ms");
    });

    it("has the chart's numbers in a table", async () => {
        mockAdminApi();
        const { click } = await user();
        render(<AdminDashboard />);

        await click(await screen.findByRole("button", { name: "Show table" }));
        const table = screen.getByRole("region", { name: "Who is using it" });
        expect(within(table).getByRole("columnheader", { name: "ChatGPT" })).toBeInTheDocument();
        // Newest first: everyone, failed, Claude, ChatGPT.
        const [, newest] = within(table).getAllByRole("row");
        expect(
            within(newest)
                .getAllByRole("cell")
                .slice(1)
                .map((cell) => cell.textContent),
        ).toEqual(["240", "12", "180", "60"]);
    });

    it("clears every panel when another range is picked, even if it fails to load", async () => {
        const requested = mockAdminApi();
        const { click } = await user();
        render(<AdminDashboard />);
        await waitFor(() => expect(figure("Tool calls")).toHaveTextContent("240"));
        await screen.findByText("get_pokemon_usage");
        await screen.findByText("claude-ai");

        for (const endpoint of ["activity", "tools", "waits", "clients", "performance"]) {
            failing.add(`${endpoint}?range=30d`);
        }
        await click(screen.getByRole("button", { name: "30 days" }));
        await waitFor(() => expect(requested).toContain("activity?range=30d"));
        expect(await screen.findAllByText("Couldn't load this: Unauthorized")).toHaveLength(5);
        expect(figure("Tool calls")).toHaveTextContent("…");
        for (const old of ["get_pokemon_usage", "claude-ai", "Call a tool"]) {
            expect(screen.queryByText(old)).not.toBeInTheDocument();
        }
        expect(screen.queryByText(/503 requests/)).not.toBeInTheDocument();
    });

    it("keeps working when one part fails to load", async () => {
        mockAdminApi({ freshness: undefined, waits: undefined });
        render(<AdminDashboard />);

        expect(await screen.findAllByText("Couldn't check: Unauthorized")).toHaveLength(3);
        await waitFor(() => expect(figure("Tool calls")).toHaveTextContent("240"));
        expect(figure("Data wait, slowest 5%")).toHaveTextContent("…");
    });

    it("says so when there is no usage yet", async () => {
        mockAdminApi({
            activity: { range: "7d", comparable: false, buckets: [], totals: [] },
            tools: { range: "7d", tools: [], failures: [] },
            clients: { range: "7d", connections: [], names: [] },
            performance: { range: "7d", requests: [], statuses: [] },
        });
        render(<AdminDashboard />);

        expect(await screen.findAllByText("No tool calls in this range.")).toHaveLength(2);
        expect(screen.getByText("No failed calls in this range.")).toBeInTheDocument();
        await waitFor(() =>
            expect(screen.getAllByText("No requests in this range.").length).toBeGreaterThan(0),
        );
    });
});
