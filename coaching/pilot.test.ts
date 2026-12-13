import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Teams } from "#lab/showdown";
import { buildPool, report, validate } from "./engine.js";
import { Jobs } from "./jobs.js";
import { Practice } from "./practice.js";
import { Versions } from "./versions.js";

const pool = buildPool();
async function example() {
    const { entries } = await pool;
    return { paste: Teams.export(entries[1].team), sheet: entries[3].id, rounds: 2, seed: 42 };
}
test("two validators, deterministic paired seats, known seed and no M-C fallback", async () => {
    const { entries, rejected } = await pool;
    assert.ok(entries.length >= 4);
    assert.ok(rejected.every((r) => !r.reason.startsWith("TypeError")));
    const team = structuredClone(entries[1].team);
    team[1].item = team[0].item;
    await assert.rejects(validate(team), /Item Clause/);
    team[1].evs = { hp: 32, atk: 32, spe: 32 };
    await assert.rejects(validate(team), /66/);
    const input = await example();
    await assert.rejects(report({ ...input, sheet: "missing" }), /quarantined/);
    const a = await report(input);
    assert.deepEqual(a, await report(input));
    assert.equal(a.provenance.format, "champions-regmd");
    for (const option of a.options) {
        assert.equal(option.wins + option.ties + option.losses, 4);
        assert.deepEqual(
            option.games.map((g) => g.seat),
            ["p1", "p2", "p1", "p2"],
        );
        assert.equal(new Set([...option.lead, ...option.back]).size, 4);
    }
});
test("isolated queue, cancellation, deadline and expiry", async () => {
    const input = await example();
    const jobs = new Jobs(50, 150, 2);
    const other = new Jobs();
    try {
        const id = jobs.start(input);
        assert.equal(jobs.start(input), id);
        assert.throws(() => other.get(id));
        const next = jobs.start({ ...input, seed: 300 });
        assert.throws(() => jobs.start({ ...input, seed: 400 }), /full/);
        assert.equal(jobs.cancel(next), "cancelled");
        await pause(100);
        assert.equal(jobs.get(id).state, "failed");
        await pause(200);
        assert.throws(() => jobs.get(id), /expired/);
        assert.equal(jobs.cancel(jobs.start(input)), "cancelled");
    } finally {
        jobs.close();
        other.close();
    }
});
test("private immutable versions, matching gates, restart and removal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "coach-test-"));
    const input = await example();
    let store = new Versions(dir);
    const a = await store.save({ input, report: await report(input) }, "original");
    store.close();
    store = new Versions(dir);
    const changed = { ...input, paste: input.paste.replace("2 HP", "1 HP") };
    const b = await store.save({ input: changed, report: await report(changed) }, "edit", a);
    assert.equal(store.compare(a, b).changes.length, 1);
    assert.equal(store.compare(a, b).matched, true);
    const unmatched = { ...input, seed: 200 };
    const c = await store.save({ input: unmatched, report: await report(unmatched) }, "other");
    assert.equal(store.compare(a, c).matched, false);
    assert.equal(store.list().length, 3);
    for (const id of [a, b, c]) {
        assert.ok(store.delete(id));
        assert.throws(() => store.get(id));
    }
    store.close();
});
test("single and best-of-three practice, invalid, duplicate and replayed decisions", async () => {
    for (const bestOf of [1, 3] as const) {
        const p = new Practice();
        try {
            const start = await p.open(await example(), bestOf);
            const id = start.id;
            assert.equal((await p.choose(id, 0, "team 1111")).decision, 0);
            const first = await p.choose(id, 0, "team 1234");
            assert.match(first.page, /Turn 1/);
            await assert.rejects(p.choose(id, 0, "team 1234"), /Stale/);
            const initial = p.observe(id);
            const checkpoint = p.checkpoint(id);
            const other = new Practice();
            try {
                const resumed = await other.resume(await example(), checkpoint);
                assert.equal(resumed.page, initial.page);
                assert.equal(resumed.decision, 1);
                await assert.rejects(
                    other.resume({ ...(await example()), seed: 99 }, checkpoint),
                    /Different/,
                );
            } finally {
                other.shutdown();
            }
            assert.throws(() => p.review(id), /Finish/);
            let state = initial;
            for (let i = 0; i < 120 && !/MATCH OVER|SET OVER/.test(state.page); i++)
                state = await p.choose(id, state.decision, "default");
            assert.match(state.page, /MATCH OVER|SET OVER/);
            const review = p.review(id);
            assert.ok(review[0].decision < state.decision);
            const copy = await p.retry(id, 1);
            assert.equal(copy.page, initial.page);
            assert.notEqual(copy.id, id);
            assert.equal(p.close(copy.id).games[0].winner, "unfinished");
            assert.ok(p.close(id).games.length >= (bestOf === 3 ? 2 : 1));
            assert.throws(() => p.observe(id));
        } finally {
            p.shutdown();
        }
    }
});
test("real SDK client can start and retrieve a background report", async () => {
    const c = new Client({ name: "test", version: "1" });
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", join(__dirname, "server.ts")],
        env: { COACH_HOME: mkdtempSync(join(tmpdir(), "coach-stdio-")) },
    });
    try {
        await c.connect(transport);
        async function invoke(name: string, args: Record<string, unknown>) {
            const r = await c.callTool({ name, arguments: args });
            assert.equal(r.content[0].type, "text");
            const text = r.content[0].text;
            assert.ok(!r.isError, text);
            return JSON.parse(text);
        }
        const { sheets } = await invoke("coach_sheets", {});
        const { paste } = await invoke("coach_sheet", { sheet: sheets[1].id });
        const { id } = await invoke("coach_start", { test: { paste, sheet: sheets[3].id } });
        for (let i = 0; i < 100; i++) {
            if ((await invoke("coach_status", { id })).state === "done") break;
            await pause(100);
        }
        assert.equal((await invoke("coach_result", { id })).report.options.length, 2);
        const version = await invoke("version_save", { id, note: "test" });
        assert.ok((await invoke("version_delete", { id: version.id, confirm: true })).deleted);
        const practice = await invoke("practice_open", { id });
        assert.match(practice.page, /Team preview/);
        await invoke("practice_close", { id: practice.id });
    } finally {
        await c.close();
    }
});

test("field selection reserves separate events and maps a weak matchup to practice", async () => {
    const { Field } = await import("./field.js");
    const jobs = new Jobs();
    try {
        const field = new Field(jobs);
        const { group, ids } = await field.start((await example()).paste, 51);
        assert.ok(ids.length >= 4);
        for (
            let i = 0;
            i < 300 && ids.some((id) => ["running", "queued"].includes(jobs.get(id).state));
            i++
        )
            await pause(100);
        const r = field.result(group);
        assert.ok(r.heldOut);
        assert.equal(r.heldOut.length, 2);
        assert.ok(r.heldOut.some((e) => e.id === r.weakestJob));
        assert.equal(
            new Set([...r.selection, ...r.heldOut].map((e) => e.sheet.split("-")[0])).size,
            ids.length,
        );
    } finally {
        jobs.close();
    }
});
