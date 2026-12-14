import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { getFullLearnset } from "../src/data-loader.js";
import { practiceAdditions, practiceLearnset } from "./eligibility.js";
import { buildPool, practiceNames, provenance, validate } from "./engine.js";
import { type Key, score } from "./research/study.js";

test("practice-only additions require an exact species and do not mutate the public dex", async (t) => {
    assert.deepEqual(practiceNames(["Floette"]), ["Floette"]);
    const raw = JSON.stringify(getFullLearnset("Meganium"));
    for (const [species, moves] of Object.entries(practiceAdditions)) {
        for (const move of moves)
            assert.deepEqual(practiceLearnset(species)?.[move], ["champions"]);
    }
    assert.equal(JSON.stringify(getFullLearnset("Meganium")), raw);
    assert.deepEqual(practiceLearnset("Floette"), getFullLearnset("Floette"));
    if (provenance.pool !== "46996b7df9fcfe8376a3c7976117caa94ccf66f4af098bee29bb88b16889d6c4")
        return t.skip("Local snapshot changed");
    const original = await buildPool("audit");
    const practice = await buildPool();
    assert.equal(original.entries.length, 32);
    assert.equal(practice.entries.length, 39);
    assert.equal(practice.rejected[0].reason, "Error: Unsupported planner ability");
    assert.ok(original.entries.every((e) => practice.entries.some((p) => p.id === e.id)));
    const changed = structuredClone(
        practice.entries.find((e) => !original.entries.some((p) => p.id === e.id))!.team,
    );
    await assert.rejects(validate(changed, "audit"));
    await validate(changed);
    changed[0].moves[0] = "Definitely Not A Move";
    await assert.rejects(validate(changed));
});

// Execute the actual worksheet controller without a browser, participants,
// network or persisted files. A tiny synthetic fixture gives an exact answer.
const key: Key = {
    packet: "a".repeat(64),
    cases: [
        { id: "one", phase: "baseline", A: 0.75, B: 0.25 },
        { id: "two", phase: "practice", A: 0.25, B: 0.75 },
        { id: "three", phase: "transfer", A: 0, B: 1 },
    ],
};
async function worksheet(arm: "coach" | "control") {
    const template = readFileSync(join(__dirname, "research/worksheet.html"), "utf8");
    const script = template.match(/<script>([\s\S]+?)<\/script>/)![1];
    const cards = key.cases.map(({ phase, id }) => ({
        phase,
        id,
        board: "BOARD",
        A: "First",
        B: "Second",
        hint: phase === "practice" ? "Advice" : undefined,
    }));
    const elements = Object.fromEntries(
        Array.from(template.matchAll(/ id="([^"]+)"/g), ([, id]) => [
            id,
            { focus() {}, reset() {} },
        ]),
    ) as Record<string, any>;
    elements.packet.textContent = JSON.stringify({ packet: key.packet, cards });
    let choice = "A";
    let saved: Blob | undefined;
    runInNewContext(script, {
        window: { scrollTo() {} },
        document: {
            getElementById: (id: string) => elements[id],
            createElement: () => ({ click() {} }),
        },
        crypto: { randomUUID, getRandomValues: () => [arm === "coach" ? 0 : 255] },
        Blob,
        URL: {
            createObjectURL(file: Blob) {
                saved = file;
                return "blob:test";
            },
        },
        setTimeout() {},
        FormData: class {
            get(field: string) {
                return field === "choice" ? choice : elements.rating.disabled ? null : "yes";
            }
        },
    });
    elements.start.onclick();
    const submit = () => elements.case.onsubmit({ preventDefault() {} });
    assert.equal(elements.feedback.hidden, true);
    submit();
    assert.equal(elements.feedback.hidden, true);
    submit();
    assert.equal(elements.feedback.hidden, false);
    assert.equal(elements.feedback.textContent === "Advice", arm === "coach");
    choice = arm === "coach" ? "B" : "A";
    submit();
    assert.equal(elements.feedback.hidden, true);
    assert.equal(elements.feedback.textContent, "");
    assert.equal(elements.rating.disabled, true);
    submit();
    assert.equal(elements.done.hidden, false);
    elements.save.onclick();
    assert.ok(saved);
    return JSON.parse(await saved.text());
}

test("the worksheet gates explanations on a first choice, exports both arms and scores transfer once per participant", async () => {
    const [treated, control] = await Promise.all([worksheet("coach"), worksheet("control")]);
    assert.equal(score(key, [treated]).transferLift, null);
    const result = score(key, [treated, control]);
    assert.equal(result.coach?.helpful, 1);
    assert.equal(result.coach?.immediate, 0.5);
    assert.equal(result.control?.immediate, 0);
    assert.equal(result.coach?.gain, 0.25);
    assert.equal(result.transferLift, 1);
    assert.equal(result.transferInterval95, null);
    const replicated = score(key, [
        treated,
        control,
        await worksheet("coach"),
        await worksheet("control"),
    ]);
    assert.deepEqual(replicated.transferInterval95, [1, 1]);
    assert.throws(() => score(key, [treated, treated]), /duplicate/);
    for (const invalid of [
        { ...treated, packet: "stale" },
        { ...control, arm: "other" },
        { ...treated, arm: "control" },
        { ...treated, answers: treated.answers.slice(0, 2) },
        { ...treated, answers: [...treated.answers].reverse() },
        {
            ...treated,
            answers: [{ ...treated.answers[0], final: "B" }, ...treated.answers.slice(1)],
        },
        { ...treated, name: "Unexpected field" },
    ])
        assert.throws(() => score(key, [invalid]));
});
