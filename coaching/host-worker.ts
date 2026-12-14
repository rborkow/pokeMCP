import { analyze, InvalidTeam, type Submission } from "./scouting.js";

process.once("message", async (input: Submission) => {
    try {
        const result = await analyze(input, (done, count) => process.send!({ done, count }));
        process.send!({ result }, () => process.disconnect());
    } catch (error) {
        process.send!(
            { error: error instanceof InvalidTeam ? error.message : "Analysis failed" },
            () => process.disconnect(),
        );
    }
});
