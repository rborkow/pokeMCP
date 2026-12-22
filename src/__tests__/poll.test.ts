import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { pollProblems } from "../../scripts/lib/poll.js";

describe("pollProblems", () => {
    const run = async (results: string[][], attempts: number) => {
        let checks = 0;
        let waits = 0;
        const problems = await pollProblems(
            () => results[checks++],
            attempts,
            async () => waits++,
        );
        return { problems, checks, waits };
    };

    it("passes once a later read is up to date", async () => {
        assert.deepEqual(await run([["stale"], ["stale"], []], 5), {
            problems: [],
            checks: 3,
            waits: 2,
        });
    });

    it("does not wait when the first read is right", async () => {
        assert.deepEqual(await run([[]], 5), { problems: [], checks: 1, waits: 0 });
    });

    it("reports the last problems when the data never arrives", async () => {
        assert.deepEqual(await run([["a"], ["b"], ["c"]], 3), {
            problems: ["c"],
            checks: 3,
            waits: 2,
        });
    });
});
