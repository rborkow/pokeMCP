import type { lesson } from "./lesson.js";

export function lessonText(result: Awaited<ReturnType<typeof lesson>>) {
    const { decision, turn, original, comparison: c, reads } = result;
    const lines: string[] = [];
    if (result.recap) {
        lines.push(
            "Game review. Each verdict compares simulated alternatives. A good result on the recorded turn can still differ.",
        );
        for (const r of result.recap)
            lines.push(
                `Turn ${r.turn} (coach ${r.decision}) · ${r.topic ?? "No comparison"} · ${r.signal}. ${r.observed.join(" ")}`.trim(),
            );
    }
    lines.push(`Turn ${turn}, decision ${decision}. You played ${original}.`);
    if (!c) return [...lines, result.reason].join("\n");
    lines.push(c.topic, c.cue, c.description, c.verdict, `Test “${c.action}”.`, c.explanation);
    if (c.warning) lines.push(c.warning);
    if (c.tradeoffs.upside) lines.push(c.tradeoffs.upside);
    if (c.tradeoffs.downside) lines.push(c.tradeoffs.downside);
    if (reads.length) {
        const cues = reads.flatMap((r) => {
            const risks = [
                r.guard >= 0.2 ? "a shield" : null,
                r.switch >= 0.2 ? "a switch" : null,
            ].filter(Boolean);
            return risks.length ? [`${r.species} — allow for ${risks.join(" or ")}`] : [];
        });
        if (cues.length)
            lines.push(`Patterns in older replays suggest a risk. ${cues.join(". ")}.`);
    }
    const show = (title: string, sequence: string[]) => {
        if (sequence.length) lines.push(`${title}  ${sequence.join(" → ")}`);
    };
    show("Sample original", c.example.original);
    show("Sample change", c.example.change);
    show("Possible follow-up", c.example.followUp);
    if (c.risk) {
        show("A sample with a worse final result", c.risk.change);
        show("How that line continued", c.risk.followUp);
    }
    lines.push(
        c.question,
        result.assumptions,
        "Type retry to play this branch. Type back to restore the previous path.",
    );
    return lines.join("\n");
}
