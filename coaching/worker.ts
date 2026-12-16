import { type Input, report } from "./engine.js";

process.once("message", async (input) => {
    try {
        process.send!({
            state: "done",
            report: await report(input as Input),
            cpuMs: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1000),
        });
    } catch (error) {
        process.send!({ state: "failed", error: String(error) });
    } finally {
        process.disconnect();
    }
});
