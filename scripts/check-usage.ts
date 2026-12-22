/**
 * Check fetched statistics with the connector's own tools before they are
 * uploaded (see lib/usage-check.ts). Exits non-zero when the tools can't read
 * them, which stops the workflow and leaves the last good data in place.
 *
 * Only Champions regulations are checked. fetch-stats also collects other formats, but the
 * connector never reads those.
 *
 * Usage:
 *   bun run check-usage munchstats   # src/cached-munchstats/, before upload-munchstats
 *   bun run check-usage smogon       # Champions formats in src/cached-stats/, before upload-stats
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REGULATIONS } from "../src/regulations/registry.js";
import { MUNCHSTATS_CACHE_DIR, MUNCHSTATS_KV_PREFIX } from "./lib/munchstats.js";
import { checkUsage } from "./lib/usage-check.js";

const source = process.argv[2];
if (source !== "munchstats" && source !== "smogon") {
    console.error("Say which statistics to check: munchstats or smogon.");
    process.exit(2);
}

/** Names come from a third party; a line break in one could start another workflow command. */
const annotate = (level: "error" | "warning", text: string) =>
    console.log(`::${level}::${text.replace(/%/g, "%25").replace(/[\r\n]+/g, " ")}`);

async function main() {
    let checked = 0;
    for (const regulation of REGULATIONS) {
        const [prefix, file] =
            source === "munchstats"
                ? [
                      `${MUNCHSTATS_KV_PREFIX}:${regulation.id}`,
                      join(MUNCHSTATS_CACHE_DIR, `${regulation.id}.json`),
                  ]
                : [
                      regulation.showdownFormatId,
                      join("src/cached-stats", `${regulation.showdownFormatId}.json`),
                  ];
        // The fetch step decides which formats are due and fails if one it needs is missing.
        if (!prefix || !existsSync(file)) continue;
        const { data } = JSON.parse(readFileSync(file, "utf-8"));
        // upload-stats skips these too.
        if (!data?.info || !data?.data) continue;
        checked++;
        const { problems, warnings } = await checkUsage(regulation, prefix, data.info, data.data);
        for (const text of warnings) annotate("warning", `${regulation.id}: ${text}`);
        for (const text of problems) annotate("error", `${regulation.id}: ${text}`);
        if (problems.length) process.exitCode = 1;
        console.log(
            `${regulation.id}: ${Object.keys(data.data).length} Pokémon, ` +
                `${problems.length} problems, ${warnings.length} warnings`,
        );
    }
    if (!checked) {
        console.error(`No fetched ${source} statistics to check. Run the fetch first.`);
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error("check-usage failed:", error);
    process.exit(1);
});
