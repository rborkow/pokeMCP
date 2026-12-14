import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { setTimeout as pause } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Teams } from "#lab/showdown";
import { buildPool } from "./engine.js";
import { HostedCoach } from "./hosted.js";
import { lessonText } from "./lesson-text.js";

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
            let choices: string[] = [];
            let retry: string[] | undefined;
            let back: string[] | undefined;
            let current = drill;
            let history = open.history;
            let moments = open.moments;
            console.log(
                "Use debrief for a game review, coach for the last turn or coach N for decision N. Test your own line with whatif N <choice>. Use history to see decision numbers.",
            );
            let index = 0;
            let revised = false;
            let alternate = false;
            let rival = false;
            try {
                while (true) {
                    const answer = (
                        await ui.question(
                            "Choice, coach, debrief, whatif, retry, back, history, undo, reset, swap plan, rival, next, revision or quit > ",
                        )
                    ).trim();
                    if (answer === "quit") break;
                    if (answer === "history") {
                        if (!history.length) console.log("No choices yet.");
                        for (const [n, entry] of history.entries()) {
                            console.log(n, "Turn", entry.turn, entry.kind, entry.choice);
                            const moment = moments.find(
                                (row: { decision: number }) => row.decision === n,
                            );
                            if (moment?.facts.length) console.log("  ", moment.facts.join(" "));
                        }
                        continue;
                    }
                    const review = answer.match(/^coach(?: (\d+))?$/);
                    const test = answer.match(/^whatif (\d+) (.+)$/);
                    if (review || test || answer === "debrief") {
                        retry = undefined;
                        try {
                            const n = review?.[1] ?? test?.[1];
                            const feedback = await call(`${path}/lesson`, {
                                drill: current,
                                path: choices,
                                decision: n === undefined ? undefined : Number(n),
                                alternative: test?.[2],
                                debrief: answer === "debrief",
                            });
                            retry = feedback.retry;
                            console.log(lessonText(feedback));
                        } catch (error) {
                            console.error(
                                error instanceof Error ? error.message : "Review unavailable",
                            );
                        }
                        continue;
                    }
                    if ((answer === "retry" && !retry) || (answer === "back" && !back)) {
                        console.log(
                            "Use coach after playing a turn, then retry a suggested branch.",
                        );
                        continue;
                    }
                    const previous = choices.slice();
                    const previousPlan = { current, back, alternate, rival, index, revised };
                    const command = [
                        "retry",
                        "back",
                        "undo",
                        "reset",
                        "swap plan",
                        "rival",
                        "next",
                        "revision",
                    ].includes(answer);
                    if (answer === "retry") choices = retry!;
                    else if (answer === "back") choices = back!;
                    else if (answer === "undo") choices.pop();
                    else if (command) {
                        if (answer === "revision" && !report.review) {
                            console.log("Load a second paste with --revision to compare teams.");
                            continue;
                        }
                        choices.length = 0;
                        back = undefined;
                        alternate =
                            answer === "swap plan" ? !alternate : answer === "reset" && alternate;
                        if (answer === "rival") rival = !rival;
                        if (answer === "next") index = (index + 1) % report.matchups.length;
                        if (answer === "revision") revised = !revised;
                    } else choices.push(answer);
                    const match = report.matchups[index][revised ? "revision" : "original"];
                    current = rival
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
                        if (answer === "retry" || answer === "back") back = previous;
                        if (answer === "retry" || answer === "back") {
                            const branch = Math.min(previous.length, choices.length);
                            const firstChange = previous.findIndex(
                                (x, i) => i < branch && x !== choices[i],
                            );
                            const facts = (rows: { decision: number; facts: string[] }[]) =>
                                rows.find((r) => r.decision === firstChange)?.facts.join(" ");
                            if (firstChange >= 0) {
                                console.log("Same-seed replay at decision", firstChange);
                                console.log(
                                    "Previous branch",
                                    facts(moments) || "No recorded turning point yet.",
                                );
                                console.log(
                                    "Current branch",
                                    facts(state.moments) || "No recorded turning point yet.",
                                );
                            }
                        }
                        moments = state.moments;
                        history = state.history;
                        retry = undefined;
                        console.log(state.page);
                        if (state.review) console.log(state.review.message);
                    } catch (error) {
                        choices = previous;
                        ({ current, back, alternate, rival, index, revised } = previousPlan);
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
