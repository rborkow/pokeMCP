/**
 * Runs the connector's own tools over freshly fetched statistics, before they
 * are stored. A source whose format changes, or a new source with a different
 * shape, otherwise reaches users as quietly wrong answers: in December 2026 the
 * first in-game data had names where Smogon has ids, and every calculation lost
 * its default item and ability without an error.
 *
 * A `problem` means the tools can't read the data as a whole, so it should not
 * be stored. A `warning` is about single names or Pokémon, usually something
 * new that the bundled data or the calculator doesn't have yet.
 */
import { championsGeneration } from "../../src/connector/champions-calc.js";
import { checkTeamThreats, loadCalc, loadTypical } from "../../src/connector/matchup.js";
import { resolvePokemon } from "../../src/connector/pokemon.js";
import { getPokemonUsage, getTopUsage } from "../../src/connector/usage.js";
import { toID } from "../../src/data-loader.js";
import { statsKeyFor } from "../../src/regulations/registry.js";
import type { RegulationSet } from "../../src/regulations/types.js";
import { getPokemonStats } from "../../src/stats.js";
import { usageKvEntries } from "./kv-entries.js";

/** How many of the most used Pokémon are put through the tools. */
const SAMPLE = 20;
/** Share of the sample, or of a kind of name, that may fail before the data is refused. */
const TOLERANCE = 0.2;

export interface UsageCheck {
    problems: string[];
    warnings: string[];
}

const KINDS = [
    ["Items", "items"],
    ["Moves", "moves"],
    ["Abilities", "abilities"],
] as const;
const PARTS = ["Abilities", "Items", "Moves", "Spreads"] as const;
/** Smogon's entries for an empty slot. */
const EMPTY = new Set(["", "nothing", "noability", "noitem"]);

const list = (names: Iterable<string>) => {
    const all = [...names];
    return all.slice(0, 10).join(", ") + (all.length > 10 ? ` and ${all.length - 10} more` : "");
};

export async function checkUsage(
    regulation: RegulationSet,
    prefix: string,
    info: { usageKind?: string },
    data: Record<string, object>,
): Promise<UsageCheck> {
    const problems: string[] = [];
    const warnings: string[] = [];
    /** One failure is a warning; many mean the shape is wrong. */
    const report = (failed: string[], total: number, what: string) => {
        if (!failed.length) return;
        const text = `${failed.length} of ${total} ${what}: ${list(failed)}`;
        (failed.length > total * TOLERANCE ? problems : warnings).push(text);
    };

    const { pokemon, sets, index } = usageKvEntries(prefix, info, data);
    const stored = new Map([...pokemon, sets, index].map((e) => [e.key, e.value]));
    const env = {
        POKEMON_STATS: {
            get: async (key: string) => {
                const value = stored.get(key);
                return value === undefined ? null : JSON.parse(value);
            },
        },
    } as unknown as Env;

    // Every name, as the tools read it.
    const { calc } = await loadCalc();
    const gen = championsGeneration(calc);
    const names = Object.keys(data);
    report(
        names.filter((name) => !resolvePokemon(name)),
        names.length,
        "Pokémon names are unknown",
    );
    const seen = {
        Items: new Set<string>(),
        Moves: new Set<string>(),
        Abilities: new Set<string>(),
    };
    const unreadable: string[] = [];
    const partial: string[] = [];
    for (const name of names) {
        const stats = await getPokemonStats(name, prefix, env);
        if (!stats) unreadable.push(name);
        // A record with none of the parts is fine: in-game sets cover only the most used Pokémon.
        const parts = PARTS.filter((part) => Object.keys(stats?.[part] ?? {}).length);
        if (parts.length && parts.length < PARTS.length) partial.push(name);
        for (const [field] of KINDS) {
            for (const [id, weight] of Object.entries(stats?.[field] ?? {})) {
                if (weight > 0 && !EMPTY.has(id)) seen[field].add(id);
            }
        }
    }
    report(unreadable, names.length, "records can't be read");
    report(partial, names.length, "records have only part of a set");
    for (const [field, table] of KINDS) {
        const ids = [...seen[field]];
        if (!ids.length) {
            problems.push(`no ${table} are recorded for any Pokémon`);
            continue;
        }
        // The tools look these up as ids, so a display name counts as unknown.
        report(
            ids.filter((id) => id !== toID(id) || !gen[table].get(id)),
            ids.length,
            `${table} are unknown`,
        );
    }

    // The tools themselves, when they read this source for the regulation.
    if (statsKeyFor(regulation) !== prefix) return { problems, warnings };
    const format = regulation.id;
    const top = await getTopUsage({ format, limit: SAMPLE }, env);
    if (top.ok === false) {
        problems.push(`get_top_usage fails: ${top.message}`);
        return { problems, warnings };
    }
    const sample = (top.data as { pokemon: { name: string }[] }).pokemon.map((p) => p.name);
    const incomplete: string[] = [];
    const complete: string[] = [];
    for (const name of sample) {
        const missing: string[] = [];
        const usage = await getPokemonUsage({ pokemon: name, format }, env);
        if (usage.ok === false) {
            missing.push("get_pokemon_usage fails");
        } else {
            const shares = usage.data as Record<string, { percent: number }[]>;
            for (const part of ["abilities", "items", "moves", "spreads"]) {
                if (!shares[part].length) missing.push(`no ${part}`);
                // Rounding can push a share a little over.
                else if (shares[part].some((s) => !(s.percent <= 101))) {
                    missing.push(`${part} over 100%`);
                }
            }
        }
        const typical = await loadTypical(name, regulation, env);
        if (!typical?.ability || !typical.item || !typical.spread || typical.moves.length < 4) {
            missing.push("no complete default set");
        }
        if (missing.length) incomplete.push(`${name} (${missing.join("; ")})`);
        else complete.push(name);
    }
    report(incomplete, sample.length, "of the most used Pokémon have incomplete sets");

    if (complete.length >= 6) {
        const team = complete.slice(0, 6).map((pokemon) => ({ pokemon }));
        const threats = await checkTeamThreats({ team, format }, env);
        if (threats.ok === false) {
            warnings.push(`check_team_threats fails for the top six: ${threats.message}`);
        }
    }
    return { problems, warnings };
}
