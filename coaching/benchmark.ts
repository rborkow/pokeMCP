import { Teams } from "#lab/showdown";
import { buildPool, hash } from "./engine.js";
import { Jobs } from "./jobs.js";

async function benchmark() {
    const { entries } = await buildPool();
    const jobs = new Jobs();
    const latency = [];
    const cpu = [];
    const failures = [];
    try {
        for (let i = 0; i < 100; i++) {
            const start = performance.now();
            const id = jobs.start({
                paste: Teams.export(entries[i % entries.length].team),
                sheet: entries[(i + 7) % entries.length].id,
                seed: 100 + i,
                rounds: 2,
            });
            while (["running", "queued"].includes(jobs.get(id).state))
                await new Promise((r) => setTimeout(r, 15));
            const job = jobs.get(id);
            if (job.state === "done") {
                latency.push(Math.round(performance.now() - start));
                cpu.push(job.cpuMs ?? 0);
            } else failures.push(job.error);
        }
        console.log({
            pool: hash(entries),
            completed: latency.length,
            p95Ms: latency.sort((a, b) => a - b)[Math.ceil(latency.length * 0.95) - 1],
            cpuMs: cpu.reduce((a, b) => a + b, 0),
            errors: [...new Set(failures)],
        });
    } finally {
        jobs.close();
    }
}
benchmark();
