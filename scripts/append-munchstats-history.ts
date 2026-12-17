/**
 * Append weekly MunchStats Champions snapshots from `src/cached-munchstats/`
 * into the `META_DB` D1 time-series (`source = 'munchstats-champions'`,
 * `date = 'YYYY-MM-DD'` ISO Monday) and log an audit row in `ingestion_job`.
 *
 * Idempotent: re-running in the same week overwrites via the composite PK
 * `(format, date, source)`.
 *
 * Usage:
 *   bun run append-munchstats-history                 # remote D1
 *   D1_LOCAL=1 bun run append-munchstats-history      # local D1
 *   DRY_RUN=1 bun run append-munchstats-history       # emit SQL only
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSnapshotSql } from "./lib/d1-sql.js";
import {
    MUNCHSTATS_CACHE_DIR,
    MUNCHSTATS_SOURCE,
    type MunchstatsCacheFile,
    munchstatsToRows,
} from "./lib/munchstats.js";

const DB = process.env.D1_DATABASE || "META_DB";
const OUT_DIR = process.env.OUT_DIR || "/tmp/d1-munchstats";
const DRY_RUN = process.env.DRY_RUN === "1";
const LOCAL = process.env.D1_LOCAL === "1";
const WRANGLER_ENV = process.env.WRANGLER_ENV;

function sqlStr(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

function loadIntoD1(file: string): void {
    const args = ["wrangler", "d1", "execute", DB, LOCAL ? "--local" : "--remote", "--file", file];
    if (WRANGLER_ENV) args.push("--env", WRANGLER_ENV);
    execFileSync("npx", args, { stdio: "inherit", timeout: 300_000 });
}

function main() {
    if (!existsSync(MUNCHSTATS_CACHE_DIR)) {
        console.error(`Cache directory ${MUNCHSTATS_CACHE_DIR} does not exist.`);
        process.exit(1);
    }
    mkdirSync(OUT_DIR, { recursive: true });
    const files = readdirSync(MUNCHSTATS_CACHE_DIR).filter((f) => f.endsWith(".json"));
    if (files.length === 0) {
        console.error(`No cached JSON files found in ${MUNCHSTATS_CACHE_DIR}.`);
        process.exit(1);
    }

    let count = 0;
    for (const f of files) {
        const parsed = JSON.parse(
            readFileSync(join(MUNCHSTATS_CACHE_DIR, f), "utf-8"),
        ) as MunchstatsCacheFile;
        const result = munchstatsToRows(parsed);
        const jobId = `${MUNCHSTATS_SOURCE}:${parsed.regulationId}:${parsed.date}`;
        const jobSql =
            "INSERT OR REPLACE INTO ingestion_job " +
            "(id, job_type, started_at, finished_at, status, fetched_count, error_message) VALUES " +
            `(${sqlStr(jobId)}, ${sqlStr(MUNCHSTATS_SOURCE)}, ${sqlStr(parsed.fetchedAt)}, ` +
            `${sqlStr(new Date().toISOString())}, 'ok', ${result.rows.length}, NULL);\n`;

        const outFile = join(OUT_DIR, `${parsed.regulationId}.sql`);
        writeFileSync(outFile, `${buildSnapshotSql(result)}\n${jobSql}`);
        console.log(
            `${parsed.regulationId} ${parsed.date}: ${result.rows.length} mons → ${outFile}`,
        );
        if (!DRY_RUN) loadIntoD1(outFile);
        count++;
    }

    console.log(
        `\nAppended ${count} MunchStats snapshot(s)${DRY_RUN ? " (DRY RUN — SQL only)" : ""}.`,
    );
}

main();
