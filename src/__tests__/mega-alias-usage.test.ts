/**
 * "Mega Charizard Y" reads the same usage as "Charizard-Mega-Y" in the tools that look usage up
 * by name. Its own file: the usage index is cached per process, so a fixture added after other
 * tests have loaded it would be ignored.
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
    getCurrentRegulation,
    getDefaultUsageRegulation,
    usageRegulationFor,
} from "../connector/formats.js";
import { checkTeamThreats } from "../connector/matchup.js";
import { getUsageTrend } from "../connector/trends.js";
import { statsKeyFor } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { useInGameUsage } from "./helpers/in-game-usage.js";

useInGameUsage(getCurrentRegulation());
const STATS_FORMAT = statsKeyFor(
    usageRegulationFor(getCurrentRegulation()) as RegulationSet,
) as string;
const DEFAULT_USAGE = getDefaultUsageRegulation();
const TREND_FORMAT = DEFAULT_USAGE.showdownFormatId ?? DEFAULT_USAGE.id;

const kv = new Map<string, unknown>([
    [
        `${STATS_FORMAT}:_index`,
        {
            info: { metagame: STATS_FORMAT, usageKind: "rank" },
            pokemon: { Charizard: 0 },
            ranks: { Charizard: 14 },
            version: 2,
        },
    ],
    [
        `${STATS_FORMAT}:charizard`,
        {
            displayName: "Charizard",
            usage: 0,
            Abilities: { Blaze: 100 },
            Items: { "Charizardite Y": 100 },
            Moves: { "Heat Wave": 100, Protect: 100 },
            Spreads: { "Modest:2/0/0/32/0/32": 100 },
            Teammates: {},
        },
    ],
]);
const rows = ["2026-09", "2026-10"].map((date, i) => ({
    date,
    display_name: "Charizard",
    usage: 0,
    rank: 14 - i,
}));
const env = {
    POKEMON_STATS: { get: async (key: string) => kv.get(key) ?? null },
    META_DB: {
        prepare: (sql: string) => ({
            bind: (...args: unknown[]) => ({
                async all() {
                    if (args[0] !== TREND_FORMAT) return { results: [] };
                    if (sql.includes("FROM meta_snapshot"))
                        return { results: rows.map(({ date }) => ({ date })) };
                    if (sql.includes("pokemon_id = ?"))
                        return { results: args[2] === "charizard" ? rows : [] };
                    return { results: [] };
                },
            }),
        }),
    },
} as unknown as Env;

describe("Mega names in the game's word order, in usage looked up by name", () => {
    it("check_team_threats reports the threat's in-game rank", async () => {
        const outcome = await checkTeamThreats(
            {
                team: [
                    { pokemon: "Garchomp", nature: "Jolly", statPoints: {}, moves: ["Earthquake"] },
                ],
                threats: ["Mega Charizard Y"],
            },
            env,
        );
        assert.equal(outcome.ok, true, outcome.ok === false ? outcome.message : "");
        if (outcome.ok) {
            assert.equal(outcome.data.threats[0].usagePercent, null);
            assert.match((outcome.data.assumptions as string[]).join("\n"), /Charizard-Mega-Y #14/);
        }
    });

    it("get_usage_trend finds the history", async () => {
        const outcome = await getUsageTrend({ pokemon: "Mega Charizard Y" }, env);
        assert.equal(outcome.ok, true, outcome.ok === false ? outcome.message : "");
    });
});
