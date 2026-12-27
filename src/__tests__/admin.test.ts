import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";
import { coversPreviousPeriod, handleAdminRequest } from "../admin.js";
import {
    assessLadder,
    assessRankings,
    assessTournaments,
    expectedLadderMonth,
    getFreshness,
} from "../admin-freshness.js";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

describe("data freshness", () => {
    it("expects rankings every week, with a day to spare", () => {
        assert.equal(assessRankings(ago(7.5), NOW).problem, null);
        assert.equal(assessRankings(ago(8.5), NOW).problem, "late");
        assert.equal(assessRankings(null, NOW).problem, "missing");
        assert.equal(assessRankings("not a date", NOW).problem, "late");
    });

    it("expects last month's ladder data from the 7th", () => {
        assert.equal(expectedLadderMonth(Date.parse("2026-12-06T23:00:00Z")), "2026-10");
        assert.equal(expectedLadderMonth(Date.parse("2026-12-07T00:00:00Z")), "2026-11");
        assert.equal(expectedLadderMonth(Date.parse("2027-01-31T00:00:00Z")), "2026-12");
        assert.equal(expectedLadderMonth(Date.parse("2027-01-02T00:00:00Z")), "2026-11");

        assert.equal(assessLadder({ date: "2026-11", fetched_at: ago(17) }, NOW).problem, null);
        assert.equal(assessLadder({ date: "2026-10", fetched_at: ago(47) }, NOW).problem, "late");
        assert.equal(assessLadder(null, NOW).problem, "missing");
    });

    it("tells a failed or missed tournament run from one that finds nothing", () => {
        const ran = (days: number, status = "success") => ({ started_at: ago(days), status });
        const started = "2026-12-02";
        assert.equal(assessTournaments(ran(0.2), ago(1), started, NOW).problem, null);
        assert.equal(assessTournaments(ran(0.2, "failed"), ago(1), started, NOW).problem, "failed");
        // Still running after five hours: it died. After ten minutes: it is running.
        assert.equal(
            assessTournaments(ran(0.2, "running"), ago(1), started, NOW).problem,
            "failed",
        );
        assert.equal(assessTournaments(ran(0.007, "running"), ago(1), started, NOW).problem, null);
        assert.equal(assessTournaments(ran(2), ago(1), started, NOW).problem, "late");
        assert.equal(assessTournaments(null, null, started, NOW).problem, "missing");
        assert.equal(
            assessTournaments(ran(0.2), ago(16), started, NOW).problem,
            "no_recent_events",
        );
        assert.equal(assessTournaments(ran(0.2), null, started, NOW).problem, "no_recent_events");
        // A regulation that began this week has no results yet.
        assert.equal(assessTournaments(ran(0.2), null, "2026-12-20", NOW).problem, null);
    });

    it("reports one unreadable source without losing the others", async () => {
        const rows: [RegExp, unknown][] = [
            [/ingestion_job/, { started_at: ago(0.2), status: "success" }],
            [/tournament_event/, { event_date: ago(1) }],
            [/meta_snapshot/, { date: "2026-11", fetched_at: ago(17) }],
        ];
        const statement = (sql: string) => ({
            bind: () => statement(sql),
            first: async () => rows.find(([match]) => match.test(sql))?.[1] ?? null,
        });
        const env = {
            POKEMON_STATS: {
                get: async () => {
                    throw new Error("KV is down");
                },
            },
            META_DB: { prepare: statement },
        } as unknown as Env;
        const result = await getFreshness(env, NOW);
        assert.equal(result.rankings.problem, "unreadable");
        assert.equal(result.ladder.problem, null);
        assert.equal(result.tournaments.problem, null);
    });
});

describe("admin API", () => {
    const realFetch = globalThis.fetch;
    afterEach(() => {
        globalThis.fetch = realFetch;
    });

    const env = {
        ENVIRONMENT: "development",
        CLOUDFLARE_API_TOKEN: "token",
        CLOUDFLARE_ACCOUNT_ID: "account",
    } as unknown as Env;

    async function call(path: string, serverTimes: unknown = {}) {
        const graphql: Record<string, string>[] = [];
        const queries: string[] = [];
        globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
            if (String(url).endsWith("/graphql")) {
                graphql.push(JSON.parse(String(init?.body)).variables);
                return new Response(JSON.stringify(serverTimes));
            }
            queries.push(String(init?.body));
            return new Response(JSON.stringify({ data: [], rows: 0 }));
        }) as typeof fetch;
        const response = await handleAdminRequest(
            new Request(`https://api.pokemcp.com/admin/api/${path}`),
            env,
        );
        return { status: response.status, body: await response.json(), queries, graphql };
    }

    it("compares each range with the one before it", async () => {
        const { queries, body } = await call("activity?range=7d");
        assert.equal((body as { range: string }).range, "7d");
        assert.match(queries[0], /INTERVAL '6' HOUR\) as bucket/);
        assert.match(queries[0], /NOW\(\) - INTERVAL '7' DAY/);
        assert.match(queries[1], /> NOW\(\) - INTERVAL '14' DAY/);
    });

    it("never puts a parameter into SQL", async () => {
        for (const path of [
            "waits?range=1h'&client=claude' OR '1'='1",
            "waits?range=constructor&client=nobody",
        ]) {
            const { queries, body } = await call(path);
            assert.equal((body as { client: unknown }).client, null);
            assert.equal((body as { range: string }).range, "24h");
            for (const sql of queries) assert.doesNotMatch(sql, /blob6|OR '1'|constructor|nobody/);
        }
        const { queries } = await call("waits?client=claude");
        for (const sql of queries) assert.match(sql, /AND blob6 = 'claude'/);
    });

    it("leaves probe calls out of every tool-call query", async () => {
        for (const path of ["activity", "tools", "waits"]) {
            for (const sql of (await call(path)).queries) assert.match(sql, /blob8 != 'probe'/);
        }
    });

    it("adds Cloudflare's timing of the server, and manages without it", async () => {
        const quantiles = { cpuTimeP95: 117_839, wallTimeP95: 241_173 };
        const accounts = [{ current: [{ quantiles }], previous: [] }];
        const server = async (path: string, answer: unknown) => {
            const { body, graphql } = await call(path, answer);
            return { graphql, server: (body as { server: unknown }).server };
        };
        const day = await server("waits?range=24h", {
            data: { viewer: { accounts } },
            errors: null,
        });
        assert.deepEqual(day.server, [
            { period: "current", p95_ms: 241.173, compute_p95_ms: 117.839 },
        ]);
        const { before, from, to } = day.graphql[0];
        assert.equal(Date.parse(to) - Date.parse(from), DAY);
        assert.equal(Date.parse(from) - Date.parse(before), DAY);

        const refused = { data: null, errors: [{ message: "not authorized" }] };
        assert.deepEqual((await server("waits", refused)).server, []);
        // A figure Cloudflare left out must not read as 0 ms.
        const gap = [{ current: [{ quantiles: { ...quantiles, wallTimeP95: null } }] }];
        const partial = { data: { viewer: { accounts: gap } } };
        assert.deepEqual((await server("waits", partial)).server, []);
        const one = await server("waits?client=claude", {});
        assert.deepEqual([one.server, one.graphql], [[], []], "can't be split by assistant");
        const long = await server("waits?range=90d", {});
        assert.deepEqual([long.server, long.graphql], [[], []], "longer than Cloudflare allows");
    });

    it("refuses requests without a Cloudflare Access token in production", async () => {
        const response = await handleAdminRequest(
            new Request("https://api.pokemcp.com/admin/api/freshness"),
            { ...env, ENVIRONMENT: "production" } as unknown as Env,
        );
        assert.equal(response.status, 401);
    });

    it("compares only when the earlier period was fully recorded", () => {
        const week = { ms: 7 * DAY };
        assert.equal(coversPreviousPeriod("2026-11-12 20:02:13", week, NOW), true);
        assert.equal(coversPreviousPeriod("2026-11-12 20:02:13", { ms: 30 * DAY }, NOW), false);
        assert.equal(coversPreviousPeriod(undefined, week, NOW), false);
        // What Analytics Engine returns for the oldest row of nothing.
        assert.equal(coversPreviousPeriod("", week, NOW), false);
    });
});
