import { type ChildProcess, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { hash, type Input, provenance, type report } from "./engine.js";

type Job = {
    id: string;
    input: Input;
    key: string;
    state: "queued" | "running" | "done" | "failed" | "cancelled";
    expires: number;
    report?: Awaited<ReturnType<typeof report>>;
    error?: string;
    cpuMs?: number;
};
export class Jobs {
    private jobs = new Map<string, Job>();
    private active?: { job: Job; child: ChildProcess };
    private closed = false;
    constructor(
        private timeout = 60000,
        private ttl = 900000,
        private capacity = 8,
    ) {}
    private prune() {
        for (const [id, j] of this.jobs) if (j.expires <= Date.now()) this.jobs.delete(id);
    }
    batch(inputs: Input[]) {
        this.prune();
        if (
            this.jobs.size + inputs.length > 128 ||
            [...this.jobs.values()].filter((j) => !Number.isFinite(j.expires)).length +
                inputs.length >
                this.capacity
        )
            throw Error("Queue full");
        return inputs.map((input) => this.start(input));
    }
    start(input: Input) {
        this.prune();
        if (this.closed || process.env.COACH_PAUSED === "1") throw Error("Jobs paused");
        const key = hash(input);
        for (const j of this.jobs.values())
            if (j.key === key && !["cancelled", "failed"].includes(j.state)) return j.id;
        if (
            this.jobs.size >= 128 ||
            [...this.jobs.values()].filter((j) => !Number.isFinite(j.expires)).length >=
                this.capacity
        )
            throw Error("Queue full");
        const id = randomUUID();
        this.jobs.set(id, { id, key, input, state: "queued", expires: Number.POSITIVE_INFINITY });
        this.pump();
        return id;
    }
    private pump() {
        if (this.closed || this.active) return;
        const job = [...this.jobs.values()].find((j) => j.state === "queued");
        if (!job) return;
        job.state = "running";
        const child = fork(join(__dirname, "worker.ts"), [], {
            execArgv: ["--import", "tsx", "--max-old-space-size=384"],
            stdio: ["ignore", "ignore", "inherit", "ipc"],
            env: { PATH: process.env.PATH },
        });
        this.active = { job, child };
        const finish = (message: Partial<Job>) => {
            let data = message;
            if (job.state !== "running") return;
            if (data.report && hash(data.report.provenance) !== hash(provenance)) {
                data = { state: "failed", error: "Snapshot changed. Restart the coaching server." };
            }
            Object.assign(job, data, { expires: Date.now() + this.ttl });
            setTimeout(() => this.jobs.delete(job.id), this.ttl).unref();
            clearTimeout(timer);
            child.kill("SIGKILL");
        };
        const timer = setTimeout(
            () => finish({ state: "failed", error: "Simulation deadline exceeded" }),
            this.timeout,
        );
        child.once("message", finish);
        child.once("error", () => finish({ state: "failed", error: "Runner unavailable" }));
        child.once("close", () => {
            clearTimeout(timer);
            if (job.state === "running")
                Object.assign(job, {
                    state: "failed",
                    error: "Runner exited",
                    expires: Date.now() + this.ttl,
                });
            this.active = undefined;
            this.pump();
        });
        child.send(job.input);
    }
    get(id: string) {
        this.prune();
        const job = this.jobs.get(id);
        if (!job) throw Error("Job unknown or expired");
        return job;
    }
    cancel(id: string) {
        const j = this.get(id);
        if (j.state === "queued" || j.state === "running") {
            j.state = "cancelled";
            setTimeout(() => this.jobs.delete(j.id), this.ttl).unref();
            j.expires = Date.now() + this.ttl;
            if (this.active?.job === j) this.active.child.kill("SIGKILL");
        }
        return j.state;
    }
    close() {
        this.closed = true;
        if (this.active) this.active.child.kill("SIGKILL");
        this.jobs.clear();
    }
}
