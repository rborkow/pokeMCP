import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { replay } from "./drill.js";
import { buildPool, hash } from "./engine.js";
import type { Work } from "./host-worker.js";
import type { lesson } from "./lesson.js";
import { type analyze, model, requestSchema, type Submission } from "./scouting.js";

type Result = Awaited<ReturnType<typeof analyze>>;
type Runner = (
    input: Submission,
    signal: AbortSignal,
    progress: (done: number, count: number) => void,
) => Promise<Result>;
class PublicError extends Error {}
const work = <T>(
    job: Work,
    signal: AbortSignal,
    progress?: (done: number, count: number) => void,
) =>
    new Promise<T>((resolve, reject) => {
        const child = fork(join(__dirname, "host-worker.ts"), [], {
            cwd: join(__dirname, ".."),
            env: { PATH: process.env.PATH },
            execArgv: ["--import", "tsx", "--max-old-space-size=512"],
            stdio: ["ignore", "ignore", "ignore", "ipc"],
            signal,
            killSignal: "SIGKILL",
        });
        child.once("error", reject);
        child.on("message", (msg: { done: number; count: number; result?: T; error?: string }) => {
            if (msg.error) reject(new PublicError(msg.error));
            else if (msg.result) resolve(msg.result);
            else progress?.(msg.done, msg.count);
        });
        child.once("exit", () => reject(Error("Analysis stopped")));
        child.send(job);
    });
const run: Runner = (input, signal, progress) =>
    work<Result>({ kind: "report", input }, signal, progress);
const choice = z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9, -]+$/i);
const branch = z
    .object({
        drill: z.number().int().nonnegative(),
        path: z.array(choice).max(64).default([]),
    })
    .strict();
const review = branch
    .extend({
        path: z.array(choice).min(1).max(64),
        decision: z.number().int().nonnegative().max(63).optional(),
        alternative: choice.optional(),
        debrief: z.boolean().optional(),
    })
    .refine(
        (input) =>
            !input.debrief || (input.decision === undefined && input.alternative === undefined),
    )
    .refine((input) => input.decision === undefined || input.decision < input.path.length);
const respond = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const problem = (error: string, status: number) => respond({ error }, status);
async function body(request: Request) {
    const reader = request.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 49152) {
            void reader.cancel();
            throw new PublicError("Request too large");
        }
        text += decoder.decode(value, { stream: true });
    }
    try {
        return JSON.parse(text + decoder.decode());
    } catch {
        return null;
    }
}
type Config = {
    authenticate: (request: Request) => Promise<string | null>;
    database: string;
    runner?: Runner;
    ttlMs?: number;
    timeoutMs?: number;
};
const fingerprint = hash(model);
const columns = "id,state,created,expires,done,count,error";
type Row = {
    id: string;
    state: string;
    input: string;
    result: string;
    owner: string;
    expires: number;
};
export class HostedCoach {
    private db: DatabaseSync;
    private timer: NodeJS.Timeout;
    private active?: { id: string; controller: AbortController };
    private closed = false;
    private practicing = new Map<string, { id: string; controller: AbortController }>();
    private pool?: ReturnType<typeof buildPool>;
    constructor(private config: Config) {
        this.db = new DatabaseSync(config.database);
        this.db.exec(`PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS reports(
        id TEXT PRIMARY KEY,owner TEXT,key TEXT,model TEXT,state TEXT,created INTEGER,expires INTEGER,
        done INTEGER DEFAULT 0,count INTEGER DEFAULT 0,error TEXT,input TEXT,result TEXT);
        CREATE INDEX IF NOT EXISTS by_owner ON reports(owner,key);`);
        this.db.exec("UPDATE reports SET state='queued',done=0,count=0 WHERE state='running'");
        this.prune();
        this.timer = setInterval(() => this.prune(), 30000);
        this.timer.unref();
        this.pump();
    }
    private prune() {
        this.db.prepare("DELETE FROM reports WHERE expires<=?").run(Date.now());
        this.db
            .prepare(
                "UPDATE reports SET state='failed',error='Model changed. Resubmit.',input=NULL WHERE state='queued' AND model<>?",
            )
            .run(fingerprint);
        if (
            this.active &&
            !this.db.prepare("SELECT id FROM reports WHERE id=?").get(this.active.id)
        )
            this.active.controller.abort();
        for (const { id, controller } of this.practicing.values())
            if (!this.db.prepare("SELECT id FROM reports WHERE id=?").get(id)) controller.abort();
    }
    private pump() {
        if (this.closed || this.active) return;
        const job = this.db
            .prepare(
                "SELECT id,input FROM reports WHERE state='queued' AND expires>? ORDER BY rowid LIMIT 1",
            )
            .get(Date.now()) as Row | undefined;
        if (!job) return;
        this.db.prepare("UPDATE reports SET state='running' WHERE id=?").run(job.id);
        const controller = new AbortController();
        this.active = { id: job.id, controller };
        const deadline = setTimeout(() => controller.abort(), this.config.timeoutMs ?? 90000);
        const update = (done: number, count: number) => {
            if (!this.closed)
                this.db
                    .prepare("UPDATE reports SET done=?,count=? WHERE id=? AND state='running'")
                    .run(done, count, job.id);
        };
        const finish = (state: string, result: Result | null, error: string | null) => {
            if (!this.closed)
                this.db
                    .prepare(
                        "UPDATE reports SET state=?,result=?,error=?,input=NULL WHERE id=? AND state='running'",
                    )
                    .run(state, result ? JSON.stringify(result) : null, error, job.id);
        };
        Promise.resolve()
            .then(() =>
                (this.config.runner ?? run)(JSON.parse(job.input), controller.signal, update),
            )
            .then((result) => {
                if (controller.signal.aborted || hash(result.report.model) !== fingerprint)
                    throw Error();
                finish("done", result, null);
            })
            .catch((error) =>
                finish(
                    "failed",
                    null,
                    controller.signal.aborted
                        ? "Analysis timed out"
                        : error instanceof PublicError
                          ? error.message
                          : "Analysis failed",
                ),
            )
            .finally(() => {
                clearTimeout(deadline);
                this.active = undefined;
                this.pump();
            });
    }
    close() {
        this.closed = true;
        clearInterval(this.timer);
        this.active?.controller.abort();
        for (const { controller } of this.practicing.values()) controller.abort();
        this.db.close();
    }
    private submit(owner: string, input: Submission) {
        const key = hash([owner, fingerprint, input]);
        const existing = this.db
            .prepare(
                "SELECT id,state FROM reports WHERE owner=? AND key=? AND state IN ('queued','running','done')",
            )
            .get(owner, key);
        if (existing) return respond(existing, existing.state === "done" ? 200 : 202);
        const { total, mine, pending, ownPending } = this.db
            .prepare(`SELECT COUNT(*) total,COUNT(*) FILTER(WHERE owner=?) mine,
        COUNT(*) FILTER(WHERE state IN ('running','queued')) pending,
        COUNT(*) FILTER(WHERE owner=? AND state IN ('running','queued')) ownPending FROM reports`)
            .get(owner, owner)!;
        if (
            Number(total) >= 128 ||
            Number(mine) >= 16 ||
            Number(pending) >= 8 ||
            Number(ownPending) >= 2
        )
            return problem("Report limit reached", 429);
        const id = randomUUID();
        const now = Date.now();
        this.db
            .prepare(
                "INSERT INTO reports(id,owner,key,model,state,created,expires,input) VALUES(?,?,?,?,'queued',?,?,?)",
            )
            .run(
                id,
                owner,
                key,
                fingerprint,
                now,
                now + (this.config.ttlMs ?? 3600000),
                JSON.stringify(input),
            );
        this.pump();
        return respond({ id, state: this.active?.id === id ? "running" : "queued" }, 202);
    }
    async fetch(request: Request) {
        try {
            const principal = await this.config.authenticate(request);
            if (!principal?.trim()) return problem("Sign in required", 401);
            const owner = hash(principal);
            const path = new URL(request.url).pathname;
            const method = request.method;
            const data = method === "POST" ? await body(request) : null;
            if (this.closed) return problem("Unavailable", 503);
            this.prune();
            if (path === "/sheets" && method === "GET") {
                this.pool ??= buildPool();
                const { entries } = await this.pool;
                return respond({
                    model,
                    sheets: entries.map(({ team, ...metadata }) => ({
                        ...metadata,
                        species: team.map((m) => m.species),
                    })),
                });
            }
            if (path === "/reports") {
                if (method === "GET")
                    return respond(
                        this.db
                            .prepare(
                                `SELECT ${columns} FROM reports WHERE owner=? ORDER BY rowid DESC`,
                            )
                            .all(owner),
                    );
                if (method === "POST") {
                    const parsed = requestSchema.safeParse(data);
                    if (!parsed.success) return problem(parsed.error.issues[0].message, 400);
                    return this.submit(owner, parsed.data);
                }
            }
            const match = path.match(/^\/reports\/([a-f0-9-]+)(?:\/(cancel|practice|lesson))?$/);
            const missing = problem("Unknown report", 404);
            if (!match) return missing;
            const [, id, action] = match;
            const row = this.db
                .prepare(`SELECT ${columns},result FROM reports WHERE owner=? AND id=?`)
                .get(owner, id);
            if (!row) return missing;
            const { result, ...summary } = row;
            if ((!action && method === "DELETE") || (method === "POST" && action === "cancel")) {
                if (action) {
                    if (!["queued", "running"].includes(String(row.state)))
                        return problem("Report already ended", 409);
                    this.db
                        .prepare("UPDATE reports SET state='cancelled',input=NULL WHERE id=?")
                        .run(id);
                } else this.db.prepare("DELETE FROM reports WHERE id=?").run(id);
                if (this.active?.id === id) this.active.controller.abort();
                const session = this.practicing.get(owner);
                if (session?.id === id) session.controller.abort();
                return respond({ id, state: action ? "cancelled" : "deleted" });
            }
            const stored: Result | undefined = result ? JSON.parse(String(result)) : undefined;
            if (!action && method === "GET") return respond({ ...summary, report: stored?.report });
            if ((action === "practice" || action === "lesson") && method === "POST") {
                if (!stored || hash(stored.report.model) !== fingerprint)
                    return problem("Current report required", 409);
                const parsed = (action === "lesson" ? review : branch).safeParse(data);
                if (!parsed.success || !stored.drills[parsed.data.drill])
                    return problem("Invalid drill or path", 400);
                if (this.practicing.has(owner) || this.practicing.size >= 4)
                    return problem("Practice busy", 429);
                const controller = new AbortController();
                this.practicing.set(owner, { id, controller });
                const signal = AbortSignal.any([
                    controller.signal,
                    request.signal,
                    AbortSignal.timeout(15000),
                ]);
                try {
                    const drill = stored.drills[parsed.data.drill];
                    const outcome =
                        action === "lesson"
                            ? await work<Awaited<ReturnType<typeof lesson>>>(
                                  { kind: "lesson", drill, input: parsed.data },
                                  signal,
                              )
                            : await replay(drill, parsed.data.path);
                    if (
                        this.closed ||
                        !this.db
                            .prepare("SELECT id FROM reports WHERE id=? AND expires>?")
                            .get(id, Date.now())
                    )
                        return missing;
                    return respond(outcome, "error" in outcome && outcome.error ? 422 : 200);
                } catch (error) {
                    if (controller.signal.aborted) return missing;
                    if (signal.aborted) return problem("Practice interrupted", 408);
                    if (error instanceof PublicError && error.message !== "Analysis failed")
                        return problem(error.message, 422);
                    return problem("Practice unavailable", 503);
                } finally {
                    this.practicing.delete(owner);
                }
            }
            return missing;
        } catch (error) {
            return error instanceof PublicError
                ? problem(error.message, 413)
                : problem("Service unavailable", 503);
        }
    }
}
