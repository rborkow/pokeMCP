/**
 * The KV entries one format's statistics are stored as: `{prefix}:{pokemonId}`
 * per Pokémon and `{prefix}:_index`. The uploads write exactly these, and
 * `check-usage` runs the connector over them first, so what is checked is what
 * gets stored.
 */
import { toID } from "./munchstats.js";

export interface KvEntry {
    key: string;
    value: string;
}

interface UsageRecord {
    displayName?: string;
    usage?: number;
    rank?: number;
}

export function usageKvEntries(
    prefix: string,
    info: { usageKind?: string },
    data: Record<string, UsageRecord>,
): { pokemon: KvEntry[]; index: KvEntry } {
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
    return { pokemon, index: { key: `${prefix}:_index`, value: JSON.stringify(index) } };
}
