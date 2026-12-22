/**
 * Fetch weekly Pokémon Champions in-game usage rankings and top-N set breakdowns
 * from MunchStats (`munchstats.com/api/{format}/0/{pokemon}`) into the
 * gitignored cache at `src/cached-munchstats/{regulationId}.json`.
 *
 * Respects MunchStats's `robots.txt` (`Crawl-delay: 10`, current data only —
 * never passes `?month=`). The first seed request returns the complete ranked
 * board (`pokemon_names`, ~288 Pokémon); subsequent requests fetch detailed
 * Moves, Items, Abilities, Natures, Stat Point Spreads, and Teammates for the
 * top `TOP_N` ranked Pokémon.
 *
 * Usage:
 *   bun run fetch-munchstats                       # all configured regulations, top 120 sets
 *   TOP_N=5 FETCH_DELAY_MS=2000 bun run fetch-munchstats   # quick local dry run
 *   FORMAT_FILTER=champions-regmd bun run fetch-munchstats
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listMunchstatsRegulations } from "../src/regulations/registry.js";
import {
    MUNCHSTATS_CACHE_DIR,
    type MunchstatsApiResponse,
    normalizeMunchstatsSnapshot,
} from "./lib/munchstats.js";

const API_BASE = "https://www.munchstats.com/api";
const USER_AGENT = "pokeMCP/1.0 (+https://www.pokemcp.com; weekly Champions stats refresh)";
// Matches robots.txt Crawl-delay: 10 by default.
const FETCH_DELAY_MS = Number(process.env.FETCH_DELAY_MS || 10_000);
const rawTopN = Number(process.env.TOP_N ?? 120);
if (!Number.isFinite(rawTopN) || rawTopN < 0) {
    throw new Error(`Invalid TOP_N="${process.env.TOP_N}": expected a non-negative number`);
}
const TOP_N = Math.floor(rawTopN);
const MIN_POKEMON = Number(process.env.MIN_POKEMON || 50);
const FORMAT_FILTER = (process.env.FORMAT_FILTER || "").trim();
const SEED_CANDIDATES = (process.env.SEED_POKEMON || "Rillaboom,Incineroar,Garchomp,Whimsicott")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let lastFetch = 0;
async function fetchPokemonApi(
    munchstatsFormatId: string,
    pokemon: string,
): Promise<MunchstatsApiResponse | null> {
    const url = `${API_BASE}/${encodeURIComponent(munchstatsFormatId)}/0/${encodeURIComponent(pokemon)}`;

    for (let attempt = 0; attempt < 4; attempt++) {
        const wait = lastFetch + FETCH_DELAY_MS - Date.now();
        if (wait > 0) await delay(wait);
        lastFetch = Date.now();

        const res = await fetch(url, {
            headers: {
                Accept: "application/json",
                "User-Agent": USER_AGENT,
            },
        });

        if (res.status === 404) {
            await res.body?.cancel();
            return null;
        }
        if ((res.status === 429 || res.status >= 500) && attempt < 3) {
            const retryAfterHeader = res.headers.get("retry-after");
            const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;
            const backoff =
                Number.isFinite(retryAfter) && retryAfter > 0
                    ? retryAfter * 1000
                    : 15_000 * 2 ** attempt;
            console.log(
                `  HTTP ${res.status} for ${pokemon} — backing off ${Math.round(backoff / 1000)}s`,
            );
            await res.body?.cancel();
            await delay(backoff);
            continue;
        }
        if (!res.ok) {
            throw new Error(
                `MunchStats HTTP ${res.status} for ${url}: ${(await res.text()).slice(0, 200)}`,
            );
        }
        return (await res.json()) as MunchstatsApiResponse;
    }
    throw new Error(`MunchStats failed after retries for ${url}`);
}

function validateSeed(payload: MunchstatsApiResponse, expectedFormat: string): void {
    if (!payload || typeof payload !== "object") {
        throw new Error("MunchStats response is not a JSON object");
    }
    if (!payload.is_champions_game) {
        throw new Error(`Expected is_champions_game=true for ${expectedFormat}`);
    }
    if (!Array.isArray(payload.pokemon_names) || payload.pokemon_names.length < MIN_POKEMON) {
        throw new Error(
            `Expected at least ${MIN_POKEMON} ranked Pokémon in pokemon_names, got ${payload.pokemon_names?.length ?? 0}`,
        );
    }
    if (payload.selected_format?.[0] !== expectedFormat) {
        throw new Error(
            `Expected selected_format[0]=${expectedFormat}, got ${payload.selected_format?.[0]}`,
        );
    }
}

async function fetchRegulation(regulationId: string, munchstatsFormatId: string): Promise<void> {
    console.log(`\nFetching ${regulationId} (MunchStats: ${munchstatsFormatId})...`);

    let seed: MunchstatsApiResponse | null = null;
    for (const candidate of SEED_CANDIDATES) {
        seed = await fetchPokemonApi(munchstatsFormatId, candidate);
        if (seed) break;
    }
    if (!seed) {
        throw new Error(`Could not fetch seed Pokémon for ${munchstatsFormatId}`);
    }
    validateSeed(seed, munchstatsFormatId);
    console.log(
        `  Board: ${seed.pokemon_names.length} ranked Pokémon (updated: ${seed.champions_updated || "unknown"})`,
    );

    const details = new Map<string, MunchstatsApiResponse>();
    details.set(seed.selected_pokemon, seed);

    const targets = seed.pokemon_names
        .slice(0, TOP_N)
        .map((row) => String(row[0] ?? "").trim())
        .filter((name) => name && !details.has(name));

    console.log(`  Fetching detailed sets for top ${TOP_N} (${targets.length} remaining)...`);
    let fetched = 0;
    for (const name of targets) {
        const res = await fetchPokemonApi(munchstatsFormatId, name);
        if (res) {
            details.set(name, res);
            fetched++;
            if (fetched % 10 === 0 || fetched === targets.length) {
                console.log(`    ${fetched}/${targets.length} fetched (${name})`);
            }
        } else {
            console.log(`    skipped ${name} (404)`);
        }
    }

    const normalized = normalizeMunchstatsSnapshot({
        regulationId,
        munchstatsFormatId,
        seed,
        details,
    });

    mkdirSync(MUNCHSTATS_CACHE_DIR, { recursive: true });
    const outPath = join(MUNCHSTATS_CACHE_DIR, `${regulationId}.json`);
    writeFileSync(outPath, JSON.stringify(normalized, null, 2));
    console.log(
        `  Saved ${outPath} (${Object.keys(normalized.data.data).length} ranked, ${details.size} with full sets, week=${normalized.date})`,
    );
}

async function main() {
    const all = listMunchstatsRegulations();
    const targets = FORMAT_FILTER ? all.filter((r) => r.id === FORMAT_FILTER) : all;

    if (targets.length === 0) {
        console.error(
            FORMAT_FILTER
                ? `No regulation with munchstatsFormatId matches FORMAT_FILTER="${FORMAT_FILTER}".`
                : "No regulations have munchstatsFormatId configured.",
        );
        process.exit(1);
    }

    for (const reg of targets) {
        await fetchRegulation(reg.id, reg.munchstatsFormatId as string);
    }
    console.log(`\nFetched ${targets.length} MunchStats Champions regulation(s).`);
}

main().catch((err) => {
    console.error("fetch-munchstats failed:", err);
    process.exit(1);
});
