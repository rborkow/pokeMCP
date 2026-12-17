/**
 * plan_matchup reads every slot's usage at once, so two slots naming the same Pokémon share one
 * KV read. A miss on that shared read must not stop a slot that reads again from using what the
 * second read finds. Its own file: the usage caches are per process.
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { getCurrentRegulation, usageRegulationFor } from "../connector/formats.js";
import { planMatchup } from "../connector/plan.js";
import { statsKeyFor } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";

const STATS_FORMAT = statsKeyFor(
    usageRegulationFor(getCurrentRegulation()) as RegulationSet,
) as string;
const KINGAMBIT = {
    displayName: "Kingambit",
    usage: 0.49,
    Abilities: { defiant: 100 },
    Items: { blackglasses: 100 },
    Moves: { suckerpunch: 100, kowtowcleave: 100, ironhead: 60, protect: 60 },
    Spreads: { "Adamant:32/32/0/0/2/0": 100 },
    Teammates: {},
};

describe("plan_matchup with a shared usage read that misses", () => {
    it("uses the record a later read finds", async () => {
        let kingambitReads = 0;
        const env = {
            POKEMON_STATS: {
                async get(key: string) {
                    if (key !== `${STATS_FORMAT}:kingambit`) return null;
                    kingambitReads++;
                    return kingambitReads === 1 ? null : KINGAMBIT;
                },
            },
        } as unknown as Env;
        const full = {
            nature: "Hardy",
            statPoints: {},
            ability: "Rough Skin",
            item: "none",
            moves: ["Dragon Claw"],
        };
        const garchomp = { pokemon: "Garchomp", ...full };
        const kingambit = {
            ...full,
            pokemon: "Kingambit",
            ability: "Defiant",
            moves: ["Iron Head"],
        };
        const outcome = await planMatchup(
            {
                team: [kingambit, ...Array(5).fill(garchomp)],
                opponent: ["Kingambit", ...Array(5).fill(garchomp)],
            },
            env,
        );
        assert.equal(outcome.ok, true, outcome.ok === false ? outcome.message : "");
        assert.ok(kingambitReads >= 2);
    });
});
