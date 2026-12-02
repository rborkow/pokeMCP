/**
 * Preview states for the Speed ladder: ?view=speed-ladder, plus &tr=1 for
 * Trick Room, &tie=1 for a three-way Speed tie, &slow=1 for a paralysed
 * Whimsicott, &interactive=1 for Tailwind
 * buttons backed by a fake recalculation, and &fail=1 to make that fake fail.
 */
import type { Recalculate } from "../../shared/serverTool.js";
import "./speed-ladder.css";
import { SPEED_LADDER_FIXTURE, SPEED_LADDER_INPUT } from "./fixture.js";
import { SpeedLadder } from "./SpeedLadder.js";
import type { SpeedLadderData } from "./types.js";

type Sets = { tailwind?: boolean }[];

/** Stands in for the server: Tailwind doubles Speed; everything else stays as in the fixture. */
const fakeRecalculate =
    (fail: boolean): Recalculate<SpeedLadderData> =>
    async (args) => {
        await new Promise((resolve) => setTimeout(resolve, 700));
        if (fail) return { ok: false, message: "Couldn't find a Pokémon called \"Garchmop\"." };
        const sets = args.pokemon as Sets;
        const original = SPEED_LADDER_INPUT.pokemon as Sets;
        const entries = SPEED_LADDER_FIXTURE.order.map((entry) => {
            const on = Boolean(sets[entry.slot]?.tailwind);
            return {
                ...entry,
                speed: (entry.speed / (original[entry.slot]?.tailwind ? 2 : 1)) * (on ? 2 : 1),
                conditions: [
                    ...(on ? ["Tailwind"] : []),
                    ...entry.conditions.filter((condition) => condition !== "Tailwind"),
                ],
            };
        });
        return {
            ok: true,
            data: {
                ...SPEED_LADDER_FIXTURE,
                order: entries.sort((a, b) => a.slot - b.slot).sort((a, b) => b.speed - a.speed),
            },
        };
    };

export function preview(params: URLSearchParams) {
    const interactive = params.get("interactive") === "1";
    // Dragonite and Sinistcha brought level with Whimsicott.
    const data: SpeedLadderData =
        params.get("tie") === "1"
            ? {
                  ...SPEED_LADDER_FIXTURE,
                  order: SPEED_LADDER_FIXTURE.order.map((entry) =>
                      entry.slot === 3 || entry.slot === 6
                          ? { ...entry, speed: 184, conditions: ["+1 Speed"] }
                          : entry,
                  ),
              }
            : params.get("slow") === "1"
              ? {
                    ...SPEED_LADDER_FIXTURE,
                    order: SPEED_LADDER_FIXTURE.order.map((entry) =>
                        entry.slot === 5
                            ? { ...entry, speed: 92, conditions: ["paralysis"] }
                            : entry,
                    ),
                }
              : SPEED_LADDER_FIXTURE;
    return (
        <SpeedLadder
            data={data}
            input={interactive ? SPEED_LADDER_INPUT : null}
            recalculate={interactive ? fakeRecalculate(params.get("fail") === "1") : undefined}
            tellModel={(summary) => console.log(summary)}
            initialTrickRoom={params.get("tr") === "1" ? true : undefined}
        />
    );
}
