import { championsDex } from "#lab/showdown";
import { getFullLearnset, toID } from "../src/data-loader.js";

// Individually verified against both the pinned Champions simulator and
// Serebii's Champions AttackDex (see EVALUATION.md). Never grant a base
// species or another forme the same move implicitly. The worker does not
// import this table.
export const practiceAdditions: Readonly<Record<string, readonly string[]>> = {
    aegislash: ["poltergeist"],
    crabominable: ["machpunch"],
    floetteeternal: ["chillingwater", "drainingkiss", "trick"],
    greninjabond: ["flipturn"],
    medicham: ["coaching"],
    meganium: ["dazzlinggleam", "earthpower"],
    pyroar: ["scorchingsands"],
    raichu: ["drainpunch"],
    regice: ["mirrorcoat"],
    sceptile: ["earthpower"],
    starmie: ["liquidation"],
    staraptor: ["blazekick"],
    swampert: ["wavecrash"],
    typhlosionhisui: ["mysticalfire"],
    venusaur: ["sludgewave"],
    zangoose: ["fakeout"],
};

export function practiceLearnset(name: string) {
    const id = toID(name);
    const moves = practiceAdditions[id];
    const known = getFullLearnset(name);
    if (!moves || !known) return known;
    const extra = { ...known };
    const supported = championsDex.species.getFullLearnset(id) as {
        learnset?: Record<string, unknown>;
    }[];
    for (const move of moves)
        if (supported.some((entry) => entry.learnset?.[move])) extra[move] = ["champions"];
    return extra;
}
