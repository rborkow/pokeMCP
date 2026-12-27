/**
 * The bundled learnsets (src/data/learnsets-compact.ts) against Pokémon
 * Showdown's full table they are generated from.
 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { compactLearnsets } from "../../scripts/generate-learnsets.js";
import { Learnsets } from "../data/learnsets.js";
import { getPokemonLearnset } from "../data-loader.js";

const full = Learnsets as Record<string, { learnset?: Record<string, string[]> }>;

describe("compact learnsets", () => {
    it("are up to date with the full table", () => {
        const file = "src/data/learnsets-compact.ts";
        assert.ok(
            readFileSync(file, "utf-8") === compactLearnsets(full),
            "run `bun run generate-learnsets`",
        );
    });

    it("keep every move, with the newest way it is learned", () => {
        for (const [id, { learnset }] of Object.entries(full)) {
            const compact = getPokemonLearnset(id);
            if (!learnset) {
                assert.equal(compact, undefined, id);
                continue;
            }
            assert.deepEqual(Object.keys(compact ?? {}), Object.keys(learnset), id);
            for (const [move, sources] of Object.entries(learnset)) {
                // The order describeSource sorts by: newest generation, first listed.
                const best = [...sources].sort(
                    (a, b) => Number.parseInt(b, 10) - Number.parseInt(a, 10),
                )[0];
                assert.ok(best.startsWith(compact?.[move][0] ?? "none"), `${id} ${move}`);
            }
        }
    });

    it("has no entry for names that are only object properties", () => {
        assert.equal(getPokemonLearnset("constructor"), undefined);
    });
});
