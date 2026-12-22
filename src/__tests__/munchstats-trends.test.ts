/**
 * Tests for weekly MunchStats Champions ingestion normalizer and weekly
 * rank-based trend tools (`get_usage_trend`, `get_meta_shifts`, `get_usage_momentum`).
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { buildSnapshotSql } from "../../scripts/lib/d1-sql.js";
import {
    isoMonday,
    MUNCHSTATS_SOURCE,
    type MunchstatsApiResponse,
    munchstatsToRows,
    normalizeMunchstatsSnapshot,
    parsePercentList,
    parseRank,
    parseSpreadsList,
    parseTeammatesList,
} from "../../scripts/lib/munchstats.js";
import { getMetaShifts, getUsageMomentum, getUsageTrend } from "../connector/trends.js";
import { getPokemonUsage, getTeammates, getTopUsage } from "../connector/usage.js";
import { resolveRange, snapshotPeriodIndex } from "../meta-history.js";
import { getRegulation } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { useInGameUsage } from "./helpers/in-game-usage.js";

useInGameUsage(getRegulation("champions-regmd") as RegulationSet);

function mockWeeklyD1(
    snapshots: Record<string, { id: string; name: string; rank: number }[]>,
): Env {
    const dates = Object.keys(snapshots).sort();
    return {
        META_DB: {
            prepare(sql: string) {
                return {
                    bind(...params: unknown[]) {
                        return {
                            async all() {
                                if (sql.includes("FROM meta_snapshot")) {
                                    const [format, source] = params as [string, string];
                                    if (
                                        format === "champions-regmd" &&
                                        source === MUNCHSTATS_SOURCE
                                    ) {
                                        return { results: dates.map((date) => ({ date })) };
                                    }
                                    return { results: [] };
                                }
                                if (sql.includes("WHERE format = ? AND source = ? AND date = ?")) {
                                    const [, , date] = params as [string, string, string];
                                    const rows = (snapshots[date] ?? []).map((r) => ({
                                        pokemon_id: r.id,
                                        display_name: r.name,
                                        usage: 0,
                                        rank: r.rank,
                                        raw_count: null,
                                    }));
                                    return { results: rows };
                                }
                                if (sql.includes("pokemon_id = ? AND date BETWEEN")) {
                                    const [, , pokemonId, from, to] = params as [
                                        string,
                                        string,
                                        string,
                                        string,
                                        string,
                                    ];
                                    const results = dates
                                        .filter((d) => d >= from && d <= to)
                                        .flatMap((date) =>
                                            (snapshots[date] ?? [])
                                                .filter((r) => r.id === pokemonId)
                                                .map((r) => ({
                                                    date,
                                                    display_name: r.name,
                                                    usage: 0,
                                                    rank: r.rank,
                                                })),
                                        );
                                    return { results };
                                }
                                if (sql.includes("SELECT date, pokemon_id, display_name, rank")) {
                                    const [, , from, to] = params as [
                                        string,
                                        string,
                                        string,
                                        string,
                                    ];
                                    const results = dates
                                        .filter((d) => d >= from && d <= to)
                                        .flatMap((date) =>
                                            (snapshots[date] ?? []).map((r) => ({
                                                date,
                                                pokemon_id: r.id,
                                                display_name: r.name,
                                                rank: r.rank,
                                            })),
                                        );
                                    return { results };
                                }
                                return { results: [] };
                            },
                        };
                    },
                };
            },
        },
    } as unknown as Env;
}

describe("MunchStats Champions normalizer", () => {
    it("anchors dates to ISO Monday in UTC", () => {
        // 2026-12-17 is a Thursday -> Monday is 2026-12-14
        assert.equal(isoMonday(new Date("2026-12-17T08:30:00Z")), "2026-12-14");
        // Sunday 2026-12-20 -> Monday is still 2026-12-14
        assert.equal(isoMonday(new Date("2026-12-20T23:59:59Z")), "2026-12-14");
        // Monday 2026-12-14 -> itself
        assert.equal(isoMonday(new Date("2026-12-14T00:00:00Z")), "2026-12-14");
    });

    it("parses rank, percent lists, spreads, and teammates cleanly", () => {
        assert.equal(parseRank("#1"), 1);
        assert.equal(parseRank("#42"), 42);
        assert.equal(parseRank("42"), null);

        assert.deepEqual(
            parsePercentList([
                ["Grassy Glide", "98.0", "desc"],
                ["Nothing", "1.0", ""],
                ["Fake Out", "97.3"],
            ]),
            { "Grassy Glide": 98.0, "Fake Out": 97.3 },
        );

        assert.deepEqual(
            parseSpreadsList([["32/32/0/0/0/2", "7.0"]], { Adamant: 89.3, Brave: 4.0 }),
            { "Adamant:32/32/0/0/0/2": 7.0 },
        );

        assert.deepEqual(
            parseTeammatesList([
                ["Heatran", "#1"],
                ["Sneasler", "#2"],
            ]),
            { Heatran: 2, Sneasler: 1 },
        );
    });

    it("normalizes an API snapshot and emits valid D1 SQL", () => {
        const seed: MunchstatsApiResponse = {
            selected_format: ["championsdoubles", "[Champions] In-Game Doubles"],
            selected_pokemon: "Rillaboom",
            is_champions: true,
            is_champions_game: true,
            champions_updated: "December 16, 2026 at 14:05 UTC",
            champions_attribution: "Battle data captured in-game by MunchStats",
            pokemon_names: [
                ["Rillaboom", "#1"],
                ["Sneasler", "#2"],
            ],
            abilities_list: [["Grassy Surge", "99.9"]],
            items_list: [["Assault Vest", "79.8"]],
            moves_list: [["Grassy Glide", "98.0"]],
            natures_list: [["Adamant", "89.3"]],
            spreads_list: [["32/32/0/0/0/2", "7.0"]],
            teammates_list: [["Heatran", "#1"]],
        };

        const cache = normalizeMunchstatsSnapshot({
            regulationId: "champions-regmd",
            munchstatsFormatId: "championsdoubles",
            seed,
            details: new Map([["Rillaboom", seed]]),
            date: "2026-12-14",
            fetchedAt: "2026-12-17T08:00:00.000Z",
        });

        assert.equal(cache.date, "2026-12-14");
        assert.equal(cache.data.data.Rillaboom.rank, 1);
        assert.equal(cache.data.data.Sneasler.rank, 2);

        const rowsResult = munchstatsToRows(cache);
        assert.equal(rowsResult.header.source, MUNCHSTATS_SOURCE);
        assert.equal(rowsResult.rows.length, 2);
        assert.equal(rowsResult.rows[0].rank, 1);
        assert.ok(rowsResult.rows[0].setJson?.includes("Grassy Glide"));

        const sql = buildSnapshotSql(rowsResult);
        assert.match(sql, /INSERT OR REPLACE INTO meta_snapshot/);
        assert.match(sql, /'munchstats-champions'/);
        assert.match(sql, /'2026-12-14'/);
    });
});

describe("Weekly Champions rank-based trends", () => {
    it("measures weekly period distances accurately within the same month", () => {
        const w1 = snapshotPeriodIndex("2026-12-07", "weekly");
        const w2 = snapshotPeriodIndex("2026-12-14", "weekly");
        const w3 = snapshotPeriodIndex("2026-12-21", "weekly");
        assert.equal(w2 - w1, 1);
        assert.equal(w3 - w2, 1);

        const range = resolveRange(
            ["2026-12-07", "2026-12-14", "2026-12-21"],
            { from: "2026-12-13", to: "2026-12-21" },
            4,
            "weekly",
        );
        assert.equal(range.from, "2026-12-14");
        assert.equal(range.to, "2026-12-21");
    });

    it("serves weekly rank trends, shifts, and momentum for Reg M-D before Smogon publishes", async () => {
        const env = mockWeeklyD1({
            "2026-12-07": [
                { id: "rillaboom", name: "Rillaboom", rank: 1 },
                { id: "heatran", name: "Heatran", rank: 12 },
                { id: "incineroar", name: "Incineroar", rank: 4 },
            ],
            "2026-12-14": [
                { id: "rillaboom", name: "Rillaboom", rank: 1 },
                { id: "heatran", name: "Heatran", rank: 7 },
                { id: "incineroar", name: "Incineroar", rank: 8 },
            ],
            "2026-12-21": [
                { id: "rillaboom", name: "Rillaboom", rank: 1 },
                { id: "heatran", name: "Heatran", rank: 3 },
                { id: "incineroar", name: "Incineroar", rank: 11 },
                { id: "froslass", name: "Froslass", rank: 14 },
            ],
        });

        const trend = await getUsageTrend({ format: "champions-regmd", pokemon: "Heatran" }, env);
        assert.equal(trend.ok, true);
        if (trend.ok) {
            const d = trend.data as Record<string, any>;
            assert.equal(d.source, MUNCHSTATS_SOURCE);
            assert.equal(d.cadence, "weekly");
            assert.equal(d.metric, "rank");
            assert.equal(d.netRankChange, 9); // #12 -> #3
            assert.deepEqual(d.peakRank, { date: "2026-12-21", rank: 3 });
        }

        const shifts = await getMetaShifts({ format: "champions-regmd" }, env);
        assert.equal(shifts.ok, true);
        if (shifts.ok) {
            const d = shifts.data as Record<string, any>;
            assert.equal(d.risers[0].name, "Heatran");
            assert.equal(d.risers[0].rankChange, 9);
            assert.equal(d.fallers[0].name, "Incineroar");
            assert.equal(d.fallers[0].rankChange, -7);
            assert.equal(d.newEntrants[0].name, "Froslass");
        }

        const momentum = await getUsageMomentum({ format: "champions-regmd" }, env);
        assert.equal(momentum.ok, true);
        if (momentum.ok) {
            const d = momentum.data as Record<string, any>;
            assert.equal(d.source, MUNCHSTATS_SOURCE);
            assert.equal(d.snapshots, 3);
            assert.equal(d.rising[0].name, "Heatran");
            assert.ok(d.rising[0].slopeRanksPerPeriod > 0);
            assert.equal(d.declining[0].name, "Incineroar");
            assert.ok(d.declining[0].slopeRanksPerPeriod < 0);
        }
    });

    it("defaults get_top_usage, get_pokemon_usage, and get_teammates to Reg M-D MunchStats KV", async () => {
        const kv = new Map<string, unknown>([
            [
                "munchstats:champions-regmd:_index",
                {
                    version: 2,
                    info: {
                        metagame: "champions-regmd",
                        cutoff: 0,
                        "number of battles": 0,
                        source: MUNCHSTATS_SOURCE,
                        usageKind: "rank",
                        championsUpdated: "December 16, 2026 at 14:05 UTC",
                    },
                    pokemon: { Rillaboom: 0, Sneasler: 0, Heatran: 0 },
                    ranks: { Rillaboom: 1, Sneasler: 2, Heatran: 3 },
                },
            ],
            [
                "munchstats:champions-regmd:rillaboom",
                {
                    displayName: "Rillaboom",
                    rank: 1,
                    usage: 0,
                    Abilities: { "Grassy Surge": 99.9, Overgrow: 0.1 },
                    Items: { "Assault Vest": 79.8 },
                    Moves: { "Grassy Glide": 98.0, "Fake Out": 97.3 },
                    Spreads: { "Adamant:32/32/0/0/0/2": 7.0 },
                    Teammates: { Heatran: 10, Sneasler: 9 },
                },
            ],
        ]);
        const env = {
            POKEMON_STATS: { get: async (key: string) => kv.get(key) ?? null },
        } as unknown as Env;

        const top = await getTopUsage({ limit: 3 }, env);
        assert.equal(top.ok, true);
        if (top.ok) {
            const d = top.data as Record<string, any>;
            assert.equal(d.format, "champions-regmd");
            assert.equal(d.pokemon[0].name, "Rillaboom");
            assert.equal(d.pokemon[0].rank, 1);
            assert.equal(d.pokemon[1].name, "Sneasler");
            assert.match(top.text, /by in-game rank — Champions Reg M-D/);
        }

        const mon = await getPokemonUsage({ pokemon: "Rillaboom" }, env);
        assert.equal(mon.ok, true);
        if (mon.ok) {
            const d = mon.data as Record<string, any>;
            assert.equal(d.format, "champions-regmd");
            assert.equal(d.rank, 1);
            assert.equal(d.abilities[0].name, "Grassy Surge");
            assert.equal(d.abilities[0].percent, 99.9);
            assert.equal(d.moves[0].name, "Grassy Glide");
            assert.match(mon.text, /rank #1 \(in-game Champions via MunchStats\)/);
        }

        const mates = await getTeammates({ pokemon: "Rillaboom", limit: 2 }, env);
        assert.equal(mates.ok, true);
        if (mates.ok) {
            const d = mates.data as Record<string, any>;
            assert.equal(d.format, "champions-regmd");
            assert.equal(d.teammates[0].name, "Heatran");
            assert.equal(d.teammates[1].name, "Sneasler");
            assert.match(mates.text, /ranked in-game teammates via MunchStats/);
        }
    });
});
