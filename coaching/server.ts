// Single-owner local MCP companion. No HTTP listener or shared accounts.
import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { Teams } from "#lab/showdown";
import { assumptions, buildPool, provenance } from "./engine.js";
import { Field } from "./field.js";
import { Jobs } from "./jobs.js";
import { Practice } from "./practice.js";
import { Versions } from "./versions.js";

const server = new McpServer({ name: "pokeMCP-coaching", version: "0.1.0" });
const jobs = new Jobs();
const field = new Field(jobs);
const practice = new Practice();
let versions: Versions | undefined;
const vault = () =>
    (versions ??= new Versions(process.env.COACH_HOME || join(homedir(), ".pokemcp-coaching")));
const paste = z.string().trim().min(1).max(12000);
const input = z
    .object({
        paste,
        opponent: paste.optional(),
        sheet: z.string().max(100).optional(),
        seed: z.number().int().min(1).max(60000).default(42),
        rounds: z.number().int().min(1).max(8).default(2),
    })
    .strict()
    .refine(
        (x) => Boolean(x.opponent) !== Boolean(x.sheet),
        "Provide exactly one opponent or sheet",
    );
const id = z.uuid();
const decision = z.number().int().nonnegative();
const session = z.string().regex(/^[0-9a-f]{8,64}$/);
function tool<S extends Record<string, z.ZodTypeAny>>(
    name: string,
    description: string,
    shape: S,
    run: (args: z.infer<z.ZodObject<S>>) => unknown,
    destructive = false,
) {
    server.registerTool(
        name,
        {
            description,
            inputSchema: z.object(shape),
            annotations: { openWorldHint: false, destructiveHint: destructive },
        },
        async (args: unknown) => {
            try {
                const data = await run(z.object(shape).parse(args));
                return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
            } catch (e) {
                return {
                    content: [
                        {
                            type: "text" as const,
                            text: e instanceof Error ? e.message : "Local operation failed",
                        },
                    ],
                    isError: true,
                };
            }
        },
    );
}
tool(
    "coach_sheets",
    "List validated M-D opponent IDs and public sets. Point spreads are estimates.",
    {},
    async () => {
        const { entries, rejected } = await buildPool();
        return {
            provenance,
            assumptions,
            excluded: rejected,
            sheets: entries.map(({ id, date, sourceFormat, team }) => ({
                id,
                date,
                sourceFormat,
                species: team.map((m) => m.species),
            })),
        };
    },
);
tool(
    "coach_sheet",
    "Read a validated example as a Showdown paste with estimated points.",
    { sheet: z.string() },
    async ({ sheet }) => {
        const entry = (await buildPool()).entries.find((e) => e.id === sheet);
        if (!entry) throw Error("Unknown sheet");
        return { assumptions, paste: Teams.export(entry.team) };
    },
);
tool(
    "field_start",
    "Run a small M-D event panel. Reserve two recent tournaments for evaluation. Returns a group and individual cancellable job IDs.",
    { paste, seed: z.number().int().min(1).max(60000).default(42) },
    ({ paste, seed }) => field.start(paste, seed),
);
tool(
    "field_result",
    "Read event outcomes, pilot disagreements and a held-out practice suggestion.",
    { group: z.string().length(64) },
    ({ group }) => field.result(group),
);
tool(
    "version_import",
    "Revalidate an exported bundle and recompute its report locally. Discard supplied scores. Use version_save to persist.",
    { bundle: z.object({ input }) },
    ({ bundle }) => ({ id: jobs.start(bundle.input) }),
);
tool(
    "coach_start",
    "Test a six-set M-D paste against an opponent paste or sheet. Starts a local bot job. EVs are Champions stat points.",
    { test: input },
    ({ test }) => ({ id: jobs.start(test) }),
);
tool("coach_status", "Check a job without returning the report.", { id }, ({ id }) => {
    const { state, error } = jobs.get(id);
    return { state, error };
});
tool(
    "coach_result",
    "Read the two lead trials, their sampled losses, speed and seeds. These are bot outcomes.",
    { id },
    ({ id }) => {
        const { state, error, report } = jobs.get(id);
        return { state, error, report };
    },
);
tool(
    "coach_cancel",
    "Cancel one queued or running simulation.",
    { id },
    ({ id }) => ({ state: jobs.cancel(id) }),
    true,
);
tool(
    "version_save",
    "Only on explicit request, save a completed job with team and opponent to this OS user's private database.",
    { id, note: z.string().max(256), parent: id.optional() },
    async ({ id, note, parent }) => ({ id: await vault().save(jobs.get(id), note, parent) }),
);
tool("version_list", "List the most recent 100 saved versions and pool changes.", {}, () =>
    vault().list(),
);
tool(
    "version_export",
    "Return private team, opponent and report JSON for local export. Ask before sharing.",
    { id },
    ({ id }) => vault().get(id),
);
tool(
    "version_rerun",
    "Restore a saved team or retest a modified paste with its opponent and seed. Revalidates both teams.",
    { id, paste: paste.optional() },
    ({ id, paste }) => {
        const saved = vault().get(id);
        return {
            id: jobs.start(input.parse({ ...saved.input, paste: paste ?? saved.input.paste })),
        };
    },
);
tool(
    "version_compare",
    "Diff two versions. Pair outcomes only for compatible reports.",
    { before: id, after: id },
    ({ before, after }) => vault().compare(before, after),
);
tool(
    "version_delete",
    "Delete one saved version including its report. Requires explicit confirmation.",
    { id, confirm: z.literal(true) },
    ({ id }) => ({ deleted: vault().delete(id) }),
    true,
);
tool(
    "practice_open",
    "Practice this job's matchup against the balanced bot. Each decision lists legal choices.",
    { id, bestOf: z.union([z.literal(1), z.literal(3)]).default(1) },
    ({ id, bestOf }) => {
        const job = jobs.get(id);
        if (!job.report) throw Error("Wait for a completed report");
        return practice.open(job.input, bestOf);
    },
);
tool(
    "practice_observe",
    "Recover the current decision in this running process.",
    { id: session },
    ({ id }) => practice.observe(id),
);
tool(
    "practice_choose",
    "Submit a listed choice at the current decision number.",
    { id: session, decision, choice: z.string().max(120) },
    ({ id, decision, choice }) => practice.choose(id, decision, choice),
);
tool(
    "practice_retry",
    "Replay up to a prior decision in a separate counterfactual session. Keeps the original.",
    { id: session, decision },
    ({ id, decision }) => practice.retry(id, decision),
);
tool(
    "practice_review",
    "Find a player-visible decision to retry after the set, before closing it.",
    { id: session },
    ({ id }) => practice.review(id),
);
tool(
    "practice_checkpoint",
    "Return a replay checkpoint containing your choices. Keep it with a saved team version to resume later.",
    { id: session },
    ({ id }) => practice.checkpoint(id),
);
tool(
    "practice_resume",
    "Resume a checkpoint against a matching saved version, checking the exact decision page.",
    {
        version: id,
        checkpoint: z.object({
            fingerprint: z.string().length(64),
            bestOf: z.union([z.literal(1), z.literal(3)]),
            choices: z.array(z.string().max(120)).max(512),
            pageHash: z.string().length(64),
        }),
    },
    ({ version, checkpoint }) =>
        practice.resume(vault().get(version).input, { ...checkpoint, bestOf: checkpoint.bestOf }),
);
tool(
    "practice_close",
    "End practice and return the player's decision and game log.",
    { id: session },
    ({ id }) => practice.close(id),
    true,
);
function close() {
    jobs.close();
    practice.shutdown();
    versions?.close();
    versions = undefined;
}
process.stdin.once("end", close);
process.once("SIGTERM", () => {
    close();
    process.exit(0);
});
server.connect(new StdioServerTransport()).catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
