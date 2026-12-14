import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { setTimeout as pause } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Teams } from "#lab/showdown";
import { buildPool } from "./engine.js";
import { HostedCoach } from "./hosted.js";

async function demo() {
    const { values } = parseArgs({
        options: {
            team: { type: "string" },
            revision: { type: "string" },
            opponent: { type: "string" },
            practice: { type: "boolean" },
            sheet: { type: "string" },
        },
    });
    const paste = values.team
        ? readFileSync(values.team, "utf8")
        : Teams.export((await buildPool()).entries[1].team);
    const revision = values.revision ? readFileSync(values.revision, "utf8") : undefined;
    const opponent = values.opponent ? readFileSync(values.opponent, "utf8") : undefined;
    // In-process example only. No socket and no external callers.
    const service = new HostedCoach({
        database: ":memory:",
        authenticate: async () => "local-example",
    });
    async function call(path: string, data?: unknown) {
        const response = await service.fetch(
            new Request(
                `https://example.invalid${path}`,
                data ? { method: "POST", body: JSON.stringify(data) } : {},
            ),
        );
        const value = (await response.json()) as any;
        if (!response.ok || value.error) throw Error(value.error);
        return value;
    }
    try {
        const { id } = await call("/reports", { paste, revision, opponent, sheet: values.sheet });
        const path = `/reports/${id}`;
        let result = await call(path);
        let last = -1;
        while (!result.report) {
            if (result.done !== last && result.count) {
                console.log(`Evaluated ${result.done}/${result.count} opponents`);
                last = result.done;
            }
            await pause(250);
            result = await call(path);
        }
        const report = result.report;
        console.log(report.games, "simulated games across", report.matchups.length, "opponents.");
        const trial = report.matchups[0].original.experiment;
        console.log(report.focus);
        if (trial)
            console.log(
                `Replay the original with "${trial.original}". Test the change with "${trial.choice}".`,
            );
        if (report.review) {
            console.log(report.review.message);
            for (const row of report.review.results)
                console.log(row.id, row.gain, "points from the edit", row.signal);
        }
        for (const { original: m } of report.matchups) {
            console.log("\n", m.id, m.advice, m.benchmark);
            if (!m.rival.responseRisk) console.log(m.rival.advice);
            console.log(
                "Opening to practice:",
                m.weakness.lead.join(" + "),
                m.weakness.points,
                "points in",
                m.weakness.games,
                "games.",
            );
        }
        console.log(report.assumptions.join("\n"));
        const drill = report.firstDrill;
        const open = await call(`${path}/practice`, { drill });
        console.log(open.page);
        if (values.practice) {
            const ui = createInterface({ input: process.stdin, output: process.stdout });
            const choices: string[] = [];
            let index = 0;
            let revised = false;
            let alternate = false;
            let rival = false;
            try {
                while (true) {
                    const answer = (
                        await ui.question(
                            "Choice, undo, reset, swap plan, rival, next, revision or quit > ",
                        )
                    ).trim();
                    if (answer === "quit") break;
                    const command = [
                        "undo",
                        "reset",
                        "swap plan",
                        "rival",
                        "next",
                        "revision",
                    ].includes(answer);
                    if (answer === "undo") choices.pop();
                    else if (command) {
                        if (answer === "revision" && !report.review) {
                            console.log("Load a second paste with --revision to compare teams.");
                            continue;
                        }
                        choices.length = 0;
                        alternate =
                            answer === "swap plan" ? !alternate : answer === "reset" && alternate;
                        if (answer === "rival") rival = !rival;
                        if (answer === "next") index = (index + 1) % report.matchups.length;
                        if (answer === "revision") revised = !revised;
                    } else choices.push(answer);
                    const match = report.matchups[index][revised ? "revision" : "original"];
                    const current = rival
                        ? alternate
                            ? match.rivalAlternativeDrill
                            : match.rivalDrill
                        : alternate
                          ? match.alternativeDrill
                          : match.drill;
                    if (command && !choices.length)
                        console.log(
                            revised ? "Revised team" : "Original team",
                            match.id,
                            alternate
                                ? "Alternate plan"
                                : rival
                                  ? match.rival.advice
                                  : match.prompt,
                        );
                    try {
                        const state = await call(`${path}/practice`, {
                            drill: current,
                            path: choices,
                        });
                        console.log(state.page);
                        if (state.review) console.log(state.review.message);
                    } catch (error) {
                        if (!command) choices.pop();
                        console.error(error instanceof Error ? error.message : "Invalid choice");
                    }
                }
            } finally {
                ui.close();
            }
            return;
        }
        if (trial)
            for (const choice of [trial.original, trial.choice]) {
                const next = await call(`${path}/practice`, { drill, path: [choice] });
                console.log(choice, next.page.split("\n").slice(0, 13).join("\n"));
            }
    } finally {
        service.close();
    }
}
demo().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
