import { z } from "zod";
import {
    getLatestStatsRegulation,
    getRegulation,
    REGULATIONS,
    statsKeyFor,
} from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";

/**
 * Formats the public connector supports: the registered regulations, and
 * nothing else. Singles tiers and arbitrary Pokémon Showdown ids are
 * deliberately not accepted here — the connector is a VGC tool, and the
 * regulations are the only formats this repo keeps legality and usage data
 * current for.
 */
export const FORMAT_IDS = REGULATIONS.map((r) => r.id) as [string, ...string[]];

/** Today as YYYY-MM-DD in UTC, the form regulation dates are compared in. */
export function todayUtc(): string {
    return new Date().toISOString().slice(0, 10);
}

const newestFirst = (regulations: readonly RegulationSet[]) =>
    [...regulations].sort((a, b) => b.startDate.localeCompare(a.startDate));

/**
 * The regulation in effect on a day: the newest one that has started. This is
 * the default for legality checks and calculations, so a new regulation is
 * checked against its own rules from its first day, weeks before Smogon
 * publishes its first usage statistics. Falls back to the oldest regulation
 * if none has started.
 *
 * @param today YYYY-MM-DD, UTC.
 */
export function getCurrentRegulation(
    today = todayUtc(),
    regulations: readonly RegulationSet[] = REGULATIONS,
): RegulationSet {
    const ordered = newestFirst(regulations);
    return ordered.find((r) => r.startDate <= today) ?? ordered[ordered.length - 1];
}

/**
 * Default for the usage-statistics tools: the newest regulation with published
 * statistics, so they work out of the box while a new regulation has none.
 * Falls back to the regulation in effect if none has statistics.
 */
export function getDefaultUsageRegulation(): RegulationSet {
    return getLatestStatsRegulation() ?? getCurrentRegulation();
}

/**
 * Where a regulation's usage sets come from: its own statistics when Smogon has
 * published them, otherwise the newest earlier regulation that has some. A new
 * regulation keeps every earlier Pokémon, so their sets are the best estimate
 * until its own month of data arrives. Callers say which regulation the sets
 * came from. `undefined` when no earlier regulation has statistics either.
 */
export function usageRegulationFor(
    regulation: RegulationSet,
    regulations: readonly RegulationSet[] = REGULATIONS,
): RegulationSet | undefined {
    if (statsKeyFor(regulation)) return regulation;
    return newestFirst(regulations).find(
        (r) => Boolean(statsKeyFor(r)) && r.startDate < regulation.startDate,
    );
}

/**
 * The newest regulation up to `regulation` with Smogon's own monthly statistics.
 * In-game rankings cover only the most used Pokémon's sets and have no
 * checks-and-counters data, so tools fall back to this and say so.
 */
export function smogonRegulationFor(
    regulation: RegulationSet,
    regulations: readonly RegulationSet[] = REGULATIONS,
): RegulationSet | undefined {
    return newestFirst(regulations).find(
        (r) => Boolean(r.showdownFormatId) && r.startDate <= regulation.startDate,
    );
}

/** A legality or calculation tool's `format` argument, defaulting to the regulation in effect. */
export function resolveRegulation(format: string | undefined): RegulationSet {
    return (format && getRegulation(format)) || getCurrentRegulation();
}

/** A usage tool's `format` argument, defaulting to the newest regulation with statistics. */
export function resolveUsageRegulation(format: string | undefined): RegulationSet {
    return (format && getRegulation(format)) || getDefaultUsageRegulation();
}

const formatDescription = (regulation: RegulationSet) =>
    `Regulation id from list_formats. Defaults to "${regulation.id}" (${regulation.displayName}).`;

/**
 * Shared `format` input for legality and calculation tools. Its default moves
 * with the calendar, so the description doesn't name it: schemas are built
 * when the Worker loads, when its clock still reads 1970, so a date taken
 * here would name the oldest regulation (it said M-A until December 2026).
 * The server instructions, built per request, name the regulation in effect.
 */
export const formatInput = z
    .enum(FORMAT_IDS)
    .optional()
    .describe(
        "Regulation id from list_formats. Defaults to the regulation in effect today, which " +
            "list_formats names.",
    );

/** Shared `format` input for usage-statistics tools. */
export const usageFormatInput = z
    .enum(FORMAT_IDS)
    .optional()
    .describe(formatDescription(getDefaultUsageRegulation()));

/** Echoed on every format-scoped result so the caller knows what was used. */
export const formatOutput = {
    format: z.string().describe("Regulation id the result applies to"),
    formatName: z.string().describe("Display name of the regulation"),
};

export function formatFields(regulation: RegulationSet): { format: string; formatName: string } {
    return { format: regulation.id, formatName: regulation.displayName };
}
