/** The comparison tools while a new regulation has a single snapshot. */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { z } from "zod";
import { CONNECTOR_TOOLS } from "../connector/tools.js";
import { getRegulation } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { useInGameUsage } from "./helpers/in-game-usage.js";

const NEW = "champions-regmd";
const EARLIER = "champions-regmc";
useInGameUsage(getRegulation(NEW) as RegulationSet);
const EARLIER_ID = getRegulation(EARLIER)?.showdownFormatId as string;

/** One week of Reg M-D; two months of Reg M-C in which Garchomp rose from 10% to 30%. */
const BOARDS: Record<string, Record<string, [string, number, number][]>> = {
    [NEW]: { "2026-12-14": [["Rillaboom", 0, 1]] },
    [EARLIER_ID]: {
        "2026-10": [
            ["Garchomp", 0.1, 2],
            ["Incineroar", 0.4, 1],
        ],
        "2026-11": [
            ["Garchomp", 0.3, 1],
            ["Incineroar", 0.2, 2],
        ],
    },
};

const env = {
    META_DB: {
        prepare: (sql: string) => ({
            bind: (format: string, _source: string, ...rest: string[]) => ({
                all: async () => {
                    const board = BOARDS[format] ?? {};
                    const pokemon = sql.includes("pokemon_id = ?") ? rest.shift() : undefined;
                    const [from, to] = rest;
                    if (sql.includes("FROM meta_snapshot")) {
                        return { results: Object.keys(board).map((date) => ({ date })) };
                    }
                    return {
                        results: Object.entries(board)
                            .filter(([date]) => date >= from && date <= (to ?? from))
                            .flatMap(([date, rows]) =>
                                rows
                                    .filter(([name]) => !pokemon || name.toLowerCase() === pokemon)
                                    .map(([name, usage, rank]) => ({
                                        date,
                                        pokemon_id: name.toLowerCase(),
                                        display_name: name,
                                        usage,
                                        rank,
                                        raw_count: null,
                                    })),
                            ),
                    };
                },
            }),
        }),
    },
} as unknown as Env;

/** Run a tool and check its result against the closed schema clients hold it to. */
async function call(name: string, args: Record<string, unknown>) {
    const tool = CONNECTOR_TOOLS.find((t) => t.name === name);
    assert.ok(tool);
    const result = await tool.run(args, env);
    if (result.ok) z.strictObject(tool.outputSchema).parse(result.data);
    return result;
}

describe("comparing snapshots in a regulation's first week", () => {
    for (const args of [{}, { format: NEW }]) {
        const asked = args.format ? "when asked for the new regulation" : "by default";

        it(`get_meta_shifts covers the regulation before it, ${asked}`, async () => {
            const result = await call("get_meta_shifts", args);
            assert.ok(result.ok);
            const data = result.data as Record<string, any>;
            assert.equal(data.format, EARLIER, "names the regulation the numbers are from");
            // For clients that show only the structured data.
            assert.match(data.formatName, /shown instead of Champions Reg M-D/);
            assert.equal(data.risers[0].name, "Garchomp");
            assert.equal(data.risers[0].changePoints, 20);
            assert.match(
                result.text,
                /^Champions Reg M-D has only one week of data so far, so this shows Champions Reg M-C/,
            );
        });

        it(`get_usage_momentum does too, in its note, ${asked}`, async () => {
            const result = await call("get_usage_momentum", args);
            assert.ok(result.ok);
            const data = result.data as Record<string, any>;
            assert.equal(data.format, EARLIER);
            assert.equal(data.rising[0].name, "Garchomp");
            assert.match(data.note, /this shows Champions Reg M-C.*Only two monthly snapshots/);
            assert.equal(result.text.match(/this shows Champions Reg M-C/g)?.length, 1);
        });
    }

    it("does not call an older regulation the one before, when that one is too short too", async (t) => {
        // Past the few minutes that snapshot dates are cached.
        const later = Date.now() + 60 * 60 * 1_000;
        t.mock.method(Date, "now", () => later);
        const older = getRegulation("champions-regmb")?.showdownFormatId as string;
        const months = BOARDS[EARLIER_ID];
        BOARDS[older] = months;
        BOARDS[EARLIER_ID] = { "2026-11": months["2026-11"] };
        try {
            const result = await call("get_meta_shifts", { format: NEW });
            assert.ok(result.ok);
            assert.match(result.text, /Reg M-B, the newest earlier regulation with enough data/);
        } finally {
            BOARDS[EARLIER_ID] = months;
            delete BOARDS[older];
        }
    });

    it("answers for the regulation itself when the caller names dates", async () => {
        for (const name of ["get_meta_shifts", "get_usage_momentum"]) {
            const result = await call(name, { format: NEW, from: "2026-12-07" });
            assert.ok(result.ok === false);
            assert.equal(result.reason, "insufficient_history");
        }
    });

    it("says nothing extra for a regulation with enough history", async () => {
        const result = await call("get_meta_shifts", { format: EARLIER });
        assert.ok(result.ok);
        assert.doesNotMatch(result.text, /so far/);
    });

    it("keeps get_usage_trend on the regulation asked for: one week is still an answer", async () => {
        const result = await call("get_usage_trend", { pokemon: "Rillaboom" });
        assert.ok(result.ok);
        assert.equal((result.data as Record<string, any>).format, NEW);
    });
});
