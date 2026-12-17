/**
 * Verify that `upload-munchstats` took effect in `POKEMON_STATS` KV:
 * reads back `munchstats:{regulationId}:_index` and confirms it matches the
 * weekly snapshot fetched in this run.
 *
 * Usage:
 *   bun run verify-munchstats
 *   KV_NAMESPACE_ID=xxx bun run verify-munchstats
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listMunchstatsRegulations } from "../src/regulations/registry.js";
import {
    MUNCHSTATS_CACHE_DIR,
    MUNCHSTATS_KV_PREFIX,
    MUNCHSTATS_SOURCE,
    type MunchstatsCacheFile,
} from "./lib/munchstats.js";

const KV_NAMESPACE_ID = process.env.KV_NAMESPACE_ID || "58525ad4ec5c454eb3e1ae7586414483";

function kvGet(key: string): string | null {
    try {
        return execFileSync(
            "npx",
            ["wrangler", "kv", "key", "get", "--remote", `--namespace-id=${KV_NAMESPACE_ID}`, key],
            { stdio: ["ignore", "pipe", "pipe"], timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
        ).toString();
    } catch {
        return null;
    }
}

function main() {
    const targets = listMunchstatsRegulations();
    if (targets.length === 0) {
        console.error("No regulations have munchstatsFormatId configured.");
        process.exit(1);
    }

    let verified = 0;
    const problems: string[] = [];

    for (const reg of targets) {
        const file = join(MUNCHSTATS_CACHE_DIR, `${reg.id}.json`);
        if (!existsSync(file)) {
            console.log(`- ${reg.id}: not fetched this run, skipping`);
            continue;
        }
        const fetched = JSON.parse(readFileSync(file, "utf-8")) as MunchstatsCacheFile;
        const key = `${MUNCHSTATS_KV_PREFIX}:${reg.id}:_index`;
        const raw = kvGet(key);
        if (!raw) {
            problems.push(`${reg.id}: KV key ${key} is missing`);
            continue;
        }
        try {
            const live = JSON.parse(raw) as {
                version?: number;
                info?: { source?: string; fetchedAt?: string };
                ranks?: Record<string, number>;
            };
            const expectedCount = Object.keys(fetched.data.data).length;
            const liveCount = Object.keys(live.ranks ?? {}).length;
            if (live.version !== 2) {
                problems.push(`${reg.id}: expected version 2, got ${live.version}`);
            } else if (live.info?.source !== MUNCHSTATS_SOURCE) {
                problems.push(
                    `${reg.id}: expected source ${MUNCHSTATS_SOURCE}, got ${live.info?.source}`,
                );
            } else if (live.info?.fetchedAt !== fetched.fetchedAt) {
                problems.push(
                    `${reg.id}: stale KV fetchedAt (${live.info?.fetchedAt} !== ${fetched.fetchedAt})`,
                );
            } else if (liveCount !== expectedCount) {
                problems.push(
                    `${reg.id}: rank count mismatch (KV=${liveCount}, fetched=${expectedCount})`,
                );
            } else {
                verified++;
                console.log(`✅ ${reg.id}: KV index matches ${fetched.date} (${liveCount} ranked)`);
            }
        } catch (err) {
            problems.push(`${reg.id}: malformed JSON in ${key}: ${String(err)}`);
        }
    }

    for (const p of problems) console.error(`::error::${p}`);
    if (problems.length > 0) process.exit(1);
    if (verified === 0) {
        console.error("::error::No MunchStats regulations were verified.");
        process.exit(1);
    }
    console.log(`\nVerified ${verified} MunchStats index(es) in KV.`);
}

main();
