import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { runPilotGame } from "#lab/pilot/match";
import { CHAMPIONS_BO3_FORMAT_ID, Teams } from "#lab/showdown";
import { replay } from "./drill.js";
import { buildPool } from "./engine.js";
import { HostedCoach } from "./hosted.js";
import { type Drill, fixed, paired } from "./scouting.js";

const config = {
    database: ":memory:",
    authenticate: async (r: Request) => r.headers.get("authorization"),
};
function client(host: HostedCoach, token = "alice") {
    return async (path: string, data?: unknown, status = 200, method = data ? "POST" : "GET") => {
        const response = await host.fetch(
            new Request(`https://example.invalid/reports${path}`, {
                method,
                headers: { authorization: token },
                body: data ? JSON.stringify(data) : undefined,
            }),
        );
        assert.equal(response.status, status);
        assert.match(response.headers.get("cache-control")!, /no-store/);
        return (await response.json()) as any;
    };
}
async function waitForJob(call: ReturnType<typeof client>, path: string) {
    for (let i = 0; i < 500; i++) {
        const job = await call(path);
        if (!["queued", "running"].includes(job.state)) return job;
        await pause(100);
    }
    throw Error("Report never completed");
}
test("paired evidence refuses mismatched scenarios, reversals and fallbacks", () => {
    const games = (scores: number[]) =>
        scores.map((score, i) => ({
            scenario: {
                seed: i === 0 ? 43 : 44,
                seat: "p1" as const,
                style: "balanced" as const,
                opening: 0,
                spread: "fast" as const,
            },
            score,
            fallbacks: 0,
            accepted: true,
            action: "",
            firstLoss: undefined,
            firstTurn: [],
        }));
    const a = games([0, 1, 1, 1, 1]);
    const b = games([1, 0, 0, 0, 0]);
    assert.equal(paired(a, b).signal, "mixed");
    b[0].score = 0;
    assert.equal(paired(a, b).signal, "favored");
    b[0].fallbacks = 1;
    assert.equal(paired(a, b).signal, "fallback");
    b[0].scenario.seed++;
    assert.throws(() => paired(a, b), /Unmatched/);
});
test("authenticated reports, revision holdout, exact replay, branches and deletion", async (t) => {
    const service = new HostedCoach(config);
    t.after(() => service.close());
    const call = client(service);
    const other = client(service, "bob");
    await client(service, "")("", undefined, 401);
    await call("", { paste: "x".repeat(50000) }, 413);
    await call("", { paste: "x", owner: "bob" }, 400);
    await call("", { paste: "x", sheet: "y", opponent: "z" }, 400);
    const { entries } = await buildPool();
    const paste = Teams.export(entries[1].team);
    const input = { paste, revision: paste, sheet: entries[3].id };
    const { id } = await call("", input, 202);
    assert.equal((await call("", input, 202)).id, id);
    const path = `/${id}`;
    assert.deepEqual(await other(""), []);
    await other(path, undefined, 404);
    await other(`${path}/cancel`, {}, 404);
    await other(path, undefined, 404, "DELETE");
    const job = await waitForJob(call, path);
    assert.equal(job.state, "done", job.error);
    assert.equal(job.done, job.count);
    assert(!("result" in job || "input" in job || "drills" in job));
    assert.equal((await call("", input)).id, id);
    const { original, revision, edit } = job.report.matchups[0];
    assert.equal(edit.signal, "tied");
    assert.equal(edit.same, 32);
    assert.equal(edit.gain, 0);
    assert.deepEqual(original.example, revision.example);
    assert.deepEqual(job.report.changes, []);
    assert.equal(original.screening.length, 3);
    assert.equal(original.recommended.confirmation.games, 32);
    const drill = job.report.firstDrill;
    const practice = `${path}/practice`;
    await other(practice, { drill }, 404);
    const start = await call(practice, { drill });
    assert.match(start.page, /Turn 1:/);
    assert.equal(start.page, (await call(practice, { drill, path: [] })).page);
    const alternate = await call(practice, { drill: original.alternativeDrill });
    assert.notEqual(start.page, alternate.page);
    assert.deepEqual(original.rival, revision.rival);
    assert.equal(original.rival.starting.games, 16);
    assert.equal(original.rival.alternative.games, 16);
    assert.equal(
        original.rival.evidence.gain,
        original.rival.alternative.points - original.rival.starting.points,
    );
    assert.equal(original.rival.responseRisk, original.rival.evidence.signal === "favored");
    const rival = await call(practice, { drill: original.rivalDrill });
    const rivalAlt = await call(practice, { drill: original.rivalAlternativeDrill });
    assert.notEqual(rival.page, rivalAlt.page);
    for (const name of original.rival.lead) {
        assert.ok(rival.page.includes(name));
        assert.ok(rivalAlt.page.includes(name));
    }
    await other(practice, { drill: original.rivalDrill }, 404);
    await call(practice, { drill, path: ["nonsense"] }, 422);
    await call(practice, { drill, path: Array(65).fill("move 1") }, 400);
    const move = original.example.action;
    const next = await call(practice, { drill, path: [move] });
    assert.equal(next.decision, 1);
    assert.deepEqual(await call(practice, { drill, path: [move] }), next);
    assert.equal(original.experiment.original, move);
    await call(practice, { drill, path: [original.experiment.choice] });
    const lesson = `${path}/lesson`;
    const review = { drill, path: [move], decision: 0, alternative: original.experiment.choice };
    await other(lesson, review, 404);
    await call(lesson, { drill, path: [] }, 400);
    await call(lesson, { ...review, decision: 1 }, 400);
    await call(lesson, { ...review, path: Array(65).fill(move) }, 400);
    await call(lesson, { ...review, alternative: "move 1\n|win|" }, 400);
    await call(lesson, { ...review, hidden: 42 }, 400);
    await call(lesson, { ...review, alternative: move }, 422);
    const running = call(lesson, review);
    await pause(25);
    await call(lesson, review, 429);
    const result = await running;
    assert.equal(result.turn, 1);
    assert.equal(result.comparison.evidence.count, 24);
    assert.deepEqual(result.retry, [original.experiment.choice]);
    assert.ok(!("world" in result || "log" in result || "request" in result));
    await call(practice, { drill, path: result.retry });
    await call(lesson, { ...review, debrief: true }, 400);
    const gameReview = { drill, path: [move], debrief: true };
    await other(lesson, gameReview, 404);
    const summary = await call(lesson, gameReview);
    assert.equal(summary.recap.length, 1);
    assert.equal(summary.recap[0].decision, 0);
    assert.ok(summary.comparison.cue);
    assert.ok(summary.comparison.topic);
    const interrupted = call(lesson, review, 404);
    await pause(25);
    await call(path, undefined, 200, "DELETE");
    await interrupted;
    await call(lesson, review, 404);
    await call(practice, { drill }, 404);
    assert.deepEqual(await call(""), []);
});
const blocked = (_input: unknown, signal: AbortSignal) =>
    new Promise<never>((_, reject) => {
        signal.throwIfAborted();
        signal.addEventListener("abort", () => reject(Error("private failure")), { once: true });
    });
test("queue bounds, owner isolation, cancellation, recovery and expiry", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "coach-test-"));
    const options = { ...config, database: join(dir, "test.sqlite"), runner: blocked };
    let host = new HostedCoach(options);
    t.after(() => {
        host.close();
        rmSync(dir, { recursive: true, force: true });
    });
    let call = client(host);
    const a = await call("", { paste: "a" }, 202);
    const b = await call("", { paste: "b" }, 202);
    await call("", { paste: "c" }, 429);
    assert.notEqual((await client(host, "bob")("", { paste: "a" }, 202)).id, a.id);
    await call(`/${a.id}/cancel`, {}, 200);
    await pause(10);
    assert.equal((await call(`/${a.id}`)).state, "cancelled");
    assert.equal((await call(`/${b.id}`)).state, "running");
    host.close();
    host = new HostedCoach({ ...options, timeoutMs: 30, ttlMs: 50 });
    call = client(host);
    assert.equal((await call(`/${b.id}`)).state, "running");
    const c = await call("", { paste: "c" }, 202);
    const failed = await waitForJob(call, `/${b.id}`);
    assert.equal(failed.error, "Analysis timed out");
    await pause(60);
    await call(`/${c.id}`, undefined, 404);
});
test("a second-seat practice path reproduces a complete game and rewinds before a faint", async () => {
    const { entries } = await buildPool();
    const drill: Drill = {
        mine: entries[1].team,
        foe: entries[3].team,
        slots: [0, 1, 2, 3],
        opponent: [1, 0, 2, 4],
        scenario: { seed: 43, style: "pressure", seat: "p2", spread: "fast", opening: 0 },
    };
    const result = await runPilotGame({
        seed: 43,
        formatId: CHAMPIONS_BO3_FORMAT_ID,
        p1: { team: drill.foe, pilot: fixed(drill.opponent, "pressure") },
        p2: { team: drill.mine, pilot: fixed(drill.slots, "balanced") },
    });
    const path = result.decisions.p2
        .filter((d) => d.kind !== "preview" && !d.error)
        .map((d) => d.choice);
    const end = await replay(drill, path);
    assert.equal(end.finished, true, end.error);
    assert.equal(
        end.winner,
        result.winner === "tie" ? "tie" : result.winner === "p2" ? "you" : "opponent",
    );
    assert.equal(end.history?.length, path.length);
    assert.ok(end.review);
    const rewind = await replay(drill, path.slice(0, end.review.retry));
    assert.equal(rewind.finished, false);
    assert.equal(rewind.review, undefined);
});
