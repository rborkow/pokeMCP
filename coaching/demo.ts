import { setTimeout as wait } from "node:timers/promises";
import { Teams } from "#lab/showdown";
import { assumptions, buildPool } from "./engine.js";
import { Field } from "./field.js";
import { Jobs } from "./jobs.js";
import { Practice } from "./practice.js";

async function demo() {
    const { entries, rejected } = await buildPool();
    const jobs = new Jobs();
    const field = new Field(jobs);
    const practice = new Practice();
    try {
        const mine = entries[1].team;
        console.log(`M-D pilot · ${entries.length} eligible sheets · ${rejected.length} excluded`);
        console.log(assumptions);
        console.log("Team", mine.map((m) => m.species).join(", "));
        const { group, ids } = await field.start(Teams.export(mine), 42);
        while (ids.some((id) => ["queued", "running"].includes(jobs.get(id).state))) await wait(50);
        const result = field.result(group);
        if (!result.weakestJob) throw Error(JSON.stringify(result.jobs));
        console.log("Selected approach", result.policy, result.selectionTie ? "(tie)" : "");
        console.log(result.interpretation);
        const job = jobs.get(result.weakestJob);
        for (const option of job.report!.options) {
            console.log(
                `Lead ${option.lead.join(" + ")} with ${option.back.join(" + ")} in back. Bot record (W/L/T) ${option.wins}/${option.losses}/${option.ties}.`,
            );
            if (option.exampleLoss)
                console.log(
                    "Example loss against",
                    option.exampleLoss.opposingLead.join(" + "),
                    "seed",
                    option.exampleLoss.seed,
                );
        }
        const session = await practice.open(job.input);
        console.log(session.page.split("Your team")[0]);
        console.log("No versions saved.");
    } finally {
        practice.shutdown();
        jobs.close();
    }
}
demo();
