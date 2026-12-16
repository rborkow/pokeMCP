import { DecisionError } from "./decision.js";
import { type LessonRequest, lesson } from "./lesson.js";
import { analyze, type Drill, InvalidTeam, type Submission } from "./scouting.js";

export type Work =
    | { kind: "report"; input: Submission }
    | { kind: "lesson"; drill: Drill; input: LessonRequest };
process.once("message", async (work: Work) => {
    try {
        const result =
            work.kind === "report"
                ? await analyze(work.input, (done, count) => process.send!({ done, count }))
                : await lesson(work.drill, work.input);
        process.send!({ result }, () => process.disconnect());
    } catch (error) {
        process.send!(
            {
                error:
                    error instanceof InvalidTeam || error instanceof DecisionError
                        ? error.message
                        : "Analysis failed",
            },
            () => process.disconnect(),
        );
    }
});
