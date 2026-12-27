/**
 * Verify that `upload-munchstats` took effect in `POKEMON_STATS` KV:
 * reads back the copy of `munchstats:{regulationId}:_index` written after it and
 * confirms it matches the weekly snapshot fetched in this run. The index itself can
 * read as the previous one for an hour (see `indexReceipt`). A new key can still take
 * a moment to appear, so a problem is read again before it counts.
 *
 * Usage:
 *   bun run verify-munchstats
 *   KV_NAMESPACE_ID=xxx bun run verify-munchstats
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { listMunchstatsRegulations } from "../src/regulations/registry.js";
import { indexReceipt, usageKvEntries } from "./lib/kv-entries.js";
import {
    MUNCHSTATS_CACHE_DIR,
    MUNCHSTATS_KV_PREFIX,
    MUNCHSTATS_SOURCE,
    type MunchstatsCacheFile,
} from "./lib/munchstats.js";
import { pollProblems } from "./lib/poll.js";

const KV_NAMESPACE_ID = process.env.KV_NAMESPACE_ID || "58525ad4ec5c454eb3e1ae7586414483";

const ATTEMPTS = 7;
const WAIT_MS = 30_000;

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

/** One read of every regulation fetched in this run. */
function check(): { problems: string[]; verified: string[] } {
    const targets = listMunchstatsRegulations();
    if (targets.length === 0) {
        return { problems: ["No regulations have munchstatsFormatId configured."], verified: [] };
    }

    const verified: string[] = [];
    const problems: string[] = [];

    for (const reg of targets) {
        const file = join(MUNCHSTATS_CACHE_DIR, `${reg.id}.json`);
        if (!existsSync(file)) {
            console.log(`- ${reg.id}: not fetched this run, skipping`);
            continue;
        }
        const fetched = JSON.parse(readFileSync(file, "utf-8")) as MunchstatsCacheFile;
        // What upload-munchstats wrote, built the same way.
        const { index } = usageKvEntries(
            `${MUNCHSTATS_KV_PREFIX}:${reg.id}`,
            fetched.data.info,
            fetched.data.data,
        );
        const { key } = indexReceipt(index, fetched.fetchedAt);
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
            const expected = JSON.parse(index.value) as { ranks?: Record<string, number> };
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
            } else if (!liveCount || !isDeepStrictEqual(live.ranks, expected.ranks)) {
                problems.push(
                    `${reg.id}: ranks differ from the fetched snapshot (${liveCount} in KV)`,
                );
            } else {
                verified.push(
                    `✅ ${reg.id}: KV index matches ${fetched.date} (${liveCount} ranked)`,
                );
            }
        } catch (err) {
            problems.push(`${reg.id}: malformed JSON in ${key}: ${String(err)}`);
        }
    }

    return { problems, verified };
}

async function main() {
    let verified: string[] = [];
    const problems = await pollProblems(
        () => {
            const result = check();
            verified = result.verified;
            return result.problems;
        },
        ATTEMPTS,
        () => {
            console.log(`KV does not match yet; reading again in ${WAIT_MS / 1000} s.`);
            return new Promise((resolve) => setTimeout(resolve, WAIT_MS));
        },
    );

    for (const line of verified) console.log(line);
    for (const p of problems) console.error(`::error::${p}`);
    if (problems.length > 0) process.exit(1);
    if (verified.length === 0) {
        console.error("::error::No MunchStats regulations were verified.");
        process.exit(1);
    }
    console.log(`\nVerified ${verified.length} MunchStats index(es) in KV.`);
}

main();
