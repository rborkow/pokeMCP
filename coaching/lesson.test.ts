import assert from "node:assert/strict";
import { test } from "node:test";
import { runPilotGame } from "#lab/pilot/match";
import { CHAMPIONS_BO3_FORMAT_ID } from "#lab/showdown";
import { DecisionError, observe, options } from "./decision.js";
import { replay, timeline } from "./drill.js";
import { continuation } from "./endgame.js";
import { buildPool } from "./engine.js";
import { compare, lesson, study } from "./lesson.js";
import { lessonText } from "./lesson-text.js";
import { positions, predict } from "./position.js";
import { context, executed, model, type Outcome, rollout, trials, visible } from "./rollout.js";
import { type Drill, fixed } from "./scouting.js";
import { group, interval } from "./statistics.js";

const data = buildPool("audit");
const ids = ["6b18276a13afd1a674546c27-4", "6aeb39360c463890f304b1c9-8"];
function fixtureTest(name: string, check: () => Promise<void>) {
    test(name, async (t) => {
        const awaited = await data;
        if (!ids.every((id) => awaited.entries.some((e) => e.id === id)))
            return t.skip("December 2026 audit sheets unavailable");
        await check();
    });
}

async function exercise(seat: "p1" | "p2" = "p1") {
    const { entries } = await data;
    // The two named sheets have a forced replacement with two legal reserves.
    const sheet = (id: string) => entries.find((e) => e.id === id)!.team;
    const drill: Drill = {
        mine: sheet(ids[0]),
        foe: sheet(ids[1]),
        slots: [0, 1, 2, 3],
        opponent: [0, 1, 2, 3],
        scenario: { seat, seed: 27, style: "pressure", spread: "fast", opening: 0 },
    };
    const hero = { team: drill.mine, pilot: fixed(drill.slots, "balanced") };
    const rival = { team: drill.foe, pilot: fixed(drill.opponent, "pressure") };
    const game = await runPilotGame({
        p1: seat === "p1" ? hero : rival,
        p2: seat === "p2" ? hero : rival,
        formatId: CHAMPIONS_BO3_FORMAT_ID,
        seed: drill.scenario.seed,
    });
    const history = game.decisions[seat].slice(1);
    assert.ok(history.every((x) => !x.error && !x.fallback));
    const path = history.map((x) => x.choice);
    const indexOfTurn = (turn: number) =>
        history.findIndex((x) => x.kind === "move" && x.turn === turn);
    return { drill, path, history, indexOfTurn };
}

test("a public position ends at its turn marker, with colour flags and last-turn Protect", () => {
    const set = (species: string) => ({ species, moves: ["Protect", "Thunderbolt"] });
    const sheets = { p1: [set("Raichu")], p2: [set("Heatran")] };
    const log = [
        "|switch|p1a: One|Raichu, L50|100/100",
        "|switch|p2a: Two|Heatran, L50|100/100",
        "|turn|1",
        "|move|p1a: One|Protect|p1a: One",
        "|-damage|p2a: Two|50/100y",
        "|turn|2",
    ];
    const frame = positions(log, sheets)[1];
    const extended = positions(
        [...log, "|move|p2a: Two|Protect|p2a: Two", "|faint|p1a: One", "|turn|3", "|win|P2"],
        sheets,
    );
    assert.deepEqual(frame, extended[1]);
    assert.equal(frame.value.hp, 0.5);
    assert.equal(frame.slots.p1[0]?.x.guarded, 1);
    assert.equal(frame.slots.p2[0]?.x.hp, 0.5);
    assert.equal(extended[2].slots.p1[0], null);
    assert.equal(extended[2].slots.p2[0]?.x.guarded, 1);
    const opposite = Object.fromEntries(Object.entries(frame.value).map(([k, v]) => [k, -v]));
    assert.ok(
        Math.abs(predict(model.value.full, frame.value) + predict(model.value.full, opposite) - 1) <
            1e-12,
    );
    assert.throws(() => predict(model.protect.full, { hp: 1 }), /Incompatible/);
});

test("separate roll and hidden seeds, public HP boundaries, and set-cluster sampling", () => {
    const list = ["screen", "finalists", "check"] as const;
    const all = list.flatMap((stage) => trials(2, stage));
    for (const key of ["roll", "hidden", "replySeed"] as const)
        assert.equal(new Set(all.map((t) => t[key])).size, all.length);
    const log = [
        "|split|p2",
        "|-damage|p2a: Heatran|71/177",
        "|-damage|p2a: Heatran|40/100",
        "|turn|4",
    ];
    assert.deepEqual(visible(log), log.slice(2));
    assert.deepEqual(visible(log, "p1"), log.slice(2));
    assert.deepEqual(visible(log, "p2"), [log[1], log[3]]);
    assert.throws(() => visible(log.slice(0, 2)));
    const clustered = group([1, 1, 1, 1, -1, -1], String, (x) => x);
    assert.deepEqual(interval(clustered), [-1, 1]);
});

fixtureTest(
    "matching observations with different unrevealed reserves and points produce identical coaching",
    async () => {
        const { drill, path } = await exercise();
        const twin = {
            ...drill,
            opponent: [0, 1, 5, 4],
            foe: drill.foe.map((m) => ({ ...m, evs: { ...m.evs, hp: 32, spe: 2 } })),
        };
        const a = await observe(drill, []);
        const b = await observe(twin, []);
        assert.equal(a.world?.level, "sampled");
        assert.deepEqual(a.request, b.request);
        const ctx = context(a);
        assert.deepEqual(ctx.frame, context(b).frame);
        assert.throws(() => context({ ...a, world: undefined }), /sampled/);
        const alternative = options(a, path[0]).alternatives[0].choice;
        const x = study(a, path[0], alternative);
        assert.deepEqual(x, study(b, path[0], alternative));
        assert.deepEqual(x.reads, []);
        assert.ok(!/(request|\|split\||\|showteam\||"evs"|\|player\|)/.test(JSON.stringify(x)));
        assert.throws(() => options(a, path[0], "default"), DecisionError);
        assert.throws(() => options(a, path[0], path[0]), DecisionError);
        assert.throws(() => options(a, path[0], "move 99, move 99"), DecisionError);
    },
);

fixtureTest(
    "a forced replacement can be studied, a forced single option abstains, and old suffixes are dropped",
    async () => {
        const { drill, path, history, indexOfTurn } = await exercise();
        const replace = history.findIndex((d) => d.kind === "switch");
        const index = indexOfTurn(2);
        assert.ok(replace >= 0 && index > replace);
        const result = await lesson(drill, { drill: 0, path, decision: replace });
        assert.equal(result.kind, "switch");
        assert.equal(result.retry?.length, replace + 1);
        assert.equal(result.comparison?.evidence.count, 24);
        assert.ok(result.comparison?.example.followUp.length);
        assert.deepEqual(result.retry?.slice(0, -1), path.slice(0, replace));
        const second = history.findIndex((d, i) => d.kind === "switch" && i > replace);
        const locked = await lesson(drill, { drill: 0, path, decision: second });
        assert.equal(locked.retry, undefined);
        assert.match(lessonText(locked), /Rewind/);
        const shorter = path.slice(0, index + 1);
        const first = await lesson(drill, { drill: 0, path: shorter });
        const same = await lesson(drill, { drill: 0, path, decision: index });
        assert.deepEqual(first, same);
        assert.equal(first.turn, 2);
        assert.ok(first.retry);
        assert.equal((await replay(drill, first.retry)).error, undefined);
        assert.match(lessonText(first), /paired endgames/);
        await assert.rejects(
            lesson(drill, { drill: 0, path, decision: path.length }),
            DecisionError,
        );
    },
);

fixtureTest(
    "second seat uses the same board for a player proposal, never the opposing choice",
    async () => {
        const { drill, path, indexOfTurn } = await exercise("p2");
        const decision = indexOfTurn(2);
        const obs = await observe(drill, path.slice(0, decision));
        assert.equal(obs.context.side, "p2");
        const ctx = context(obs);
        const test = trials(obs.turn, "check")[0];
        const action = options(obs, path[decision]).alternatives[0];
        const a = rollout(ctx, path[decision], test);
        const b = rollout(ctx, path[decision], test);
        assert.deepEqual(a, b);
        const proposed = await lesson(drill, {
            path,
            drill: 0,
            decision,
            alternative: action.choice,
        });
        assert.equal(proposed.comparison?.action, action.choice);
        assert.ok(proposed.reads.some((r) => r.guard !== undefined || r.switch !== undefined));
        assert.equal(proposed.retry?.at(-1), action.choice);
        assert.ok(
            !executed(["|move|p2a: First|Thunderbolt|p1a: Second", "|-immune|p1a: Second"], "p2", {
                ...action,
                changes: [{ ...action.changes[0], index: 0, move: "thunderbolt", direct: true }],
            }),
        );
    },
);

fixtureTest("a continuation bot knows its seat before reading the opening switches", async () => {
    const { drill, path, indexOfTurn } = await exercise();
    const obs = await observe(drill, path.slice(0, indexOfTurn(2)));
    const opening = await observe(drill, []);
    assert.equal(continuation("p1", "balanced", 27, opening.log)([], opening.request), path[0]);
    const choose = continuation("p1", "balanced", 27, obs.log);
    assert.equal(choose([], obs.request), path[indexOfTurn(2)]);
});

test("timeline separates field changes, an interrupted play and a later loss for p2", () => {
    const moments = timeline(
        [
            "|turn|1",
            "|move|p2a: Friend|Thunderbolt|p1b: Rival",
            "|-immune|p1b: Rival",
            "|-sidestart|p1: Red|move: Tailwind",
            "|-fieldstart|move: Trick Room",
            "|turn|2",
            "|move|p2b: Ally|Tackle|p1a: Rival",
            "|-activate|p1a: Rival|move: Protect",
            "|faint|p2a: Friend",
            "|faint|p1a: Rival",
            "|turn|3",
            "|faint|p2b: Ally",
        ],
        [
            { kind: "move", turn: 1, choice: "" },
            { kind: "move", turn: 2, choice: "" },
            { kind: "switch", turn: 2, choice: "" },
        ],
        "p2",
    );
    assert.equal(moments.length, 2);
    assert.deepEqual(moments[0].field, ["Their Tailwind started.", "Trick Room started."]);
    assert.deepEqual(moments[0].interruptions, ["Rival was immune to Thunderbolt."]);
    assert.deepEqual(moments[1].losses, ["Friend"]);
    assert.deepEqual(moments[1].knockouts, ["Rival"]);
    assert.deepEqual(moments[1].interruptions, ["Rival blocked Tackle with Protect."]);
});

fixtureTest(
    "debrief selects one verified retry and leaves each move's original verdict intact",
    async () => {
        const { drill, path, history } = await exercise();
        const result = await lesson(drill, { drill: 0, path, debrief: true });
        assert.ok(result.recap.length >= 2 && result.recap.length <= 4);
        const indices = result.recap.map((r) => r.decision);
        assert.deepEqual(
            [...new Set(indices)].sort((a, b) => a - b),
            indices,
        );
        assert.ok(indices.every((i) => history[i].kind === "move"));
        const standalone = await lesson(drill, {
            drill: 0,
            path: path.slice(0, result.decision + 1),
        });
        assert.deepEqual(result.comparison, standalone.comparison);
        assert.deepEqual(result.retry, standalone.retry);
        assert.equal((await replay(drill, result.retry!)).error, undefined);
        assert.match(lessonText(result), /Game review/);
        assert.match(result.comparison.question, /\?/);
        const first = result.recap.find((r) => r.signal === "rehearse");
        if (first) assert.equal(result.decision, first.decision);
        await assert.rejects(
            lesson(drill, { drill: 0, path, debrief: true, decision: 0 }),
            DecisionError,
        );
    },
);

test("a rehearsal needs execution, an endgame margin, both reply styles and a defensible short line", () => {
    const arm = (i: number, score: number): Outcome => ({
        first: [],
        lines: [],
        style: i % 2 ? "mixed" : "attack",
        score,
        terminal: false,
        earlyLoss: 0,
        earlyTaken: 0,
        taken: 0,
        lost: 0,
    });
    function pairs(delta: (i: number) => number, acted = 24) {
        return Array.from({ length: 24 }, (_, i) => ({
            a: arm(i, Number(delta(i) < 0)),
            b: arm(i, Number(delta(i) > 0)),
            difference: delta(i),
            executed: i < acted,
        }));
    }
    const gain = (i: number) => (i < 4 ? 1 : 0);
    assert.equal(compare(pairs(gain, 15)).signal, "rehearse");
    assert.equal(compare(pairs(gain, 14)).signal, "unreliable");
    assert.equal(compare(pairs((i) => -gain(i))).signal, "keep");
    assert.equal(compare(pairs((i) => (i < 3 ? 1 : 0))).signal, "mixed");
    assert.equal(compare(pairs((i) => (i === 1 ? -1 : Number(i % 2 === 0)))).signal, "mixed");
    const costly = pairs(gain);
    for (const row of costly.slice(0, 3)) row.b.lost = 1;
    assert.equal(compare(costly).signal, "mixed");
});
