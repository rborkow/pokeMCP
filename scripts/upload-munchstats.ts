/**
 * Upload cached MunchStats Champions snapshots to Cloudflare KV (`POKEMON_STATS`).
 *
 * Uses the `munchstats:` prefix so weekly MunchStats Champions data never
 * overwrites Smogon monthly keys:
 *   munchstats:{regulationId}:{pokemonId} — per-Pokémon sets & rank
 *   munchstats:{regulationId}:_index      — uploaded LAST (atomic swap)
 *
 * Usage:
 *   bun run upload-munchstats
 *   KV_NAMESPACE_ID=xxx bun run upload-munchstats
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
    MUNCHSTATS_CACHE_DIR,
    MUNCHSTATS_KV_PREFIX,
    type MunchstatsCacheFile,
    toID,
} from "./lib/munchstats.js";

const KV_NAMESPACE_ID = process.env.KV_NAMESPACE_ID || "58525ad4ec5c454eb3e1ae7586414483";
const BULK_BATCH_SIZE = 500;
const MIN_POKEMON = 50;

type BulkEntry = { key: string; value: string };

function kvBulkPut(entries: BulkEntry[]): void {
    if (entries.length === 0) return;
    const tmpFile = `/tmp/kv-munchstats-bulk-${Date.now()}.json`;
    writeFileSync(tmpFile, JSON.stringify(entries));
    try {
        execFileSync(
            "npx",
            [
                "wrangler",
                "kv",
                "bulk",
                "put",
                "--remote",
                `--namespace-id=${KV_NAMESPACE_ID}`,
                tmpFile,
            ],
            { stdio: "pipe", timeout: 120_000 },
        );
    } finally {
        unlinkSync(tmpFile);
    }
}

function uploadCacheFile(filePath: string): void {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as MunchstatsCacheFile;
    const regulationId = parsed.regulationId;
    const info = parsed.data?.info;
    const pokemonData = parsed.data?.data;

    if (!regulationId || !info || !pokemonData) {
        throw new Error(`Invalid MunchStats cache structure in ${filePath}`);
    }

    const entries = Object.values(pokemonData);
    if (entries.length < MIN_POKEMON) {
        throw new Error(
            `Refusing to upload ${regulationId}: only ${entries.length} Pokémon (< ${MIN_POKEMON})`,
        );
    }

    const prefix = `${MUNCHSTATS_KV_PREFIX}:${regulationId}`;
    console.log(`\nUploading ${prefix} (${entries.length} Pokémon, week ${parsed.date})...`);

    // 1. Per-Pokémon keys FIRST
    const pokemonEntries: BulkEntry[] = entries.map((entry) => ({
        key: `${prefix}:${toID(entry.displayName)}`,
        value: JSON.stringify(entry),
    }));

    const totalBatches = Math.ceil(pokemonEntries.length / BULK_BATCH_SIZE);
    for (let i = 0; i < pokemonEntries.length; i += BULK_BATCH_SIZE) {
        const batch = pokemonEntries.slice(i, i + BULK_BATCH_SIZE);
        const batchNum = Math.floor(i / BULK_BATCH_SIZE) + 1;
        console.log(`  Batch ${batchNum}/${totalBatches} (${batch.length} keys)...`);
        kvBulkPut(batch);
    }

    // 2. Index key LAST so production never points at missing per-Pokémon keys
    const pokemonUsageMap: Record<string, number> = {};
    const ranks: Record<string, number> = {};
    for (const entry of entries) {
        pokemonUsageMap[entry.displayName] = entry.usage ?? 0;
        ranks[entry.displayName] = entry.rank;
    }
    const index = { info, pokemon: pokemonUsageMap, ranks, version: 2 };
    console.log("  Uploading _index (last)...");
    kvBulkPut([{ key: `${prefix}:_index`, value: JSON.stringify(index) }]);
    console.log(`  Done: ${pokemonEntries.length + 1} keys uploaded for ${prefix}`);
}

function main() {
    if (!existsSync(MUNCHSTATS_CACHE_DIR)) {
        console.error(
            `Cache directory ${MUNCHSTATS_CACHE_DIR} does not exist. Run fetch-munchstats first.`,
        );
        process.exit(1);
    }
    const files = readdirSync(MUNCHSTATS_CACHE_DIR).filter((f) => f.endsWith(".json"));
    if (files.length === 0) {
        console.error(`No cached JSON files found in ${MUNCHSTATS_CACHE_DIR}.`);
        process.exit(1);
    }

    for (const file of files) {
        uploadCacheFile(join(MUNCHSTATS_CACHE_DIR, file));
    }
    console.log(`\nUploaded ${files.length} MunchStats regulation(s) to KV.`);
}

main();
