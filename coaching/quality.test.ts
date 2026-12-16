import assert from "node:assert/strict";
import { test } from "node:test";
import { Teams } from "#lab/showdown";
import { buildPool } from "./engine.js";
import { analyze, lineConfidence, play } from "./scouting.js";

test("a four-roll win needs broader support and must survive holding Mega Evolution", () => {
    const clean = { better: 3, worse: 0 };
    assert.equal(lineConfidence(undefined), "unavailable");
    assert.equal(lineConfidence(0, clean), "no-gain");
    assert.equal(lineConfidence(1, clean), "uncertain");
    assert.equal(lineConfidence(3, undefined), "uncertain");
    assert.equal(lineConfidence(3, { better: 5, worse: 1 }), "uncertain");
    assert.equal(lineConfidence(3, clean, true), "uncertain");
    assert.equal(lineConfidence(2, clean), "supported");
});

test("screen out attacks that rely on a form change or fail into Flash Fire", async (t) => {
    const { entries } = await buildPool();
    // Frozen examples found during the Dec 2026 audit. Use sheet IDs so a
    // refresh cannot silently substitute a different matchup.
    const find = (id: string) => entries.find((e) => e.id === id);
    for (const [mine, foe, excluded] of [
        [
            "6afff366ada8eea1c94ce8ca-1",
            "6b101d30ada8eea1c94d7699-1",
            /(Shadow Ball|Trick) .*at their Staraptor/,
        ],
        [
            "6b18276a13afd1a674546c27-3",
            "6aeb39360c463890f304b1c9-3",
            /Magma Storm .*at their Heatran/,
        ],
    ] as const) {
        if (!find(mine) || !find(foe))
            return t.skip("December 2026 audit sheets unavailable in this snapshot");
        const { report, drills } = await analyze({
            paste: Teams.export(find(mine).team),
            sheet: find(foe).id,
            seed: 42,
        });
        const m = report.matchups[0].original;
        assert.ok(m.experiment);
        assert.doesNotMatch(m.experiment.change.split(" instead of ")[0], excluded);
        const setup = drills[m.drill];
        const line = await play(setup, m.experiment.choice);
        assert.ok(line.accepted);
        if (m.experiment.directSlot !== undefined) assert.ok(line.landed[m.experiment.directSlot]);
        if (mine === "6afff366ada8eea1c94ce8ca-1") {
            assert.equal(m.example.opposingMega, "Staraptor");
            const held = await play(
                { ...setup, scenario: { ...setup.scenario, holdMega: true } },
                m.experiment.choice,
            );
            assert.ok(held.accepted);
            assert.equal(held.opposingMega, undefined);
        }
    }
});
