import type { RegulationSet } from "../../regulations/types.js";

/**
 * Keep a regulation on in-game (MunchStats) usage for this test file, whatever
 * the registry says. Smogon's first month gives a regulation a
 * `showdownFormatId`, which moves it to Smogon's data and would leave a test of
 * the in-game data testing nothing. Each test file runs in its own process, so
 * the change stays in the file. Call it before reading `statsKeyFor`.
 */
export function useInGameUsage(regulation: RegulationSet): void {
    delete regulation.showdownFormatId;
    regulation.munchstatsFormatId ??= "test";
}
