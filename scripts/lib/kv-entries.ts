/**
 * The KV entries one format's statistics are stored as: `{prefix}:{pokemonId}`
 * per Pokémon, `{prefix}:_sets` with what a default set needs from every one of
 * them, and `{prefix}:_index`. The uploads write exactly these, and
 * `check-usage` runs the connector over them first, so what is checked is what
 * gets stored.
 */
import { toID } from "./munchstats.js";

export interface KvEntry {
    key: string;
    value: string;
    /** Seconds until KV deletes it; kept for good when absent. */
    expiration_ttl?: number;
}

/**
 * A copy of an index under a key only this upload uses, written once the index itself has
 * been, for the upload's check to read. The index's own key can't show that a write arrived: the Worker asks
 * KV to keep it for an hour, and until then a read may return the previous one.
 */
export function indexReceipt(index: KvEntry, fetchedAt: string): KvEntry {
    return { key: `${index.key}:${fetchedAt}`, value: index.value, expiration_ttl: 24 * 60 * 60 };
}

type Tally = Record<string, number>;

interface UsageRecord {
    displayName?: string;
    usage?: number;
    rank?: number;
    Abilities?: Tally;
    Items?: Tally;
    Moves?: Tally;
    Spreads?: Tally;
}

/**
 * How many entries of each list `_sets` keeps, most used first. A default set
 * takes the top spread, ability and item and the top 12 moves, after skipping
 * empty slots. In-game lists have ten entries at most, so those are kept whole.
 */
const SET_ENTRIES = { Abilities: 6, Items: 12, Moves: 16, Spreads: 3 } as const;

function setRecord(name: string, record: UsageRecord): UsageRecord {
    const kept: UsageRecord = {
        displayName: record.displayName ?? name,
        ...(record.usage !== undefined ? { usage: record.usage } : {}),
        ...(record.rank !== undefined ? { rank: record.rank } : {}),
    };
    for (const part of Object.keys(SET_ENTRIES) as (keyof typeof SET_ENTRIES)[]) {
        const tally = record[part];
        if (!tally) continue;
        const top = new Set(
            Object.entries(tally)
                .sort(([, a], [, b]) => b - a)
                .slice(0, SET_ENTRIES[part])
                .map(([entry]) => entry),
        );
        // In the full record's order: readers break ties by it, some after merging entries.
        kept[part] = Object.fromEntries(Object.entries(tally).filter(([entry]) => top.has(entry)));
    }
    return kept;
}

export function usageKvEntries(
    prefix: string,
    info: { usageKind?: string },
    data: Record<string, UsageRecord>,
): { pokemon: KvEntry[]; sets: KvEntry; index: KvEntry } {
    const usage: Record<string, number> = {};
    const ranks: Record<string, number> = {};
    const pokemon = Object.entries(data).map(([name, record]) => {
        usage[name] = record.usage ?? 0;
        if (record.rank !== undefined) ranks[name] = record.rank;
        return {
            key: `${prefix}:${toID(name)}`,
            value: JSON.stringify({ displayName: name, ...record }),
        };
    });
    const index = {
        info,
        pokemon: usage,
        ...(info.usageKind === "rank" ? { ranks } : {}),
        version: 2,
    };
    const sets = {
        version: 1,
        pokemon: Object.fromEntries(
            Object.entries(data).map(([name, record]) => [toID(name), setRecord(name, record)]),
        ),
    };
    return {
        pokemon,
        sets: { key: `${prefix}:_sets`, value: JSON.stringify(sets) },
        index: { key: `${prefix}:_index`, value: JSON.stringify(index) },
    };
}
