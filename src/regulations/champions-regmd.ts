import { CHAMPIONS_CALENDAR } from "./champions-calendar.js";
import { CHAMPIONS_REGMD_MEGAS } from "./mega-data.js";
import type { RegulationSet } from "./types.js";

/**
 * Pokémon Champions — Regulation M-D.
 * Runs 2026-12-02 02:00 UTC → 2027-03-03 01:59 UTC, i.e. 2026-12-01 18:00 PST →
 * 2027-03-02 17:59 PST (official announcement, "Regulation Set M-D",
 * https://news.pokemon-home.com/en/page/878.html). Dates are Pacific, as for
 * the earlier regulations. Adds the first Legendary Pokémon (Heatran, the
 * Regis, Latias and Latios, Cobalion, Terrakion and Virizion), Dondozo and Tatsugiri,
 * Greninja with Battle Bond, and Mega Latias, Mega Latios, Mega Heatran and
 * Mega Tatsugiri. Items new to the game (Choice Band and Specs, Assault Vest,
 * Weakness Policy, …) need nothing here: the validator has no item allow-list.
 *
 * Showdown lists "[Gen 9 Champions] VGC 2026 Reg M-D" (mod "champions",
 * verified 2026-12-02 against smogon/pokemon-showdown master), so its stats id
 * will be `gen9championsvgc2026regmd`. `showdownFormatId` stays unset until
 * Smogon publishes M-D's first month (the 2026-12 dump, early January): set
 * now, it would make M-D the usage tools' default with no data behind it.
 * Until then calculations borrow M-C's usage sets and say so.
 *
 * Limitless code "M-D" follows M-A…M-C. Ingestion accepted unregistered
 * Champions codes already, so M-D events were stored before this file existed.
 */
export const CHAMPIONS_REGMD: RegulationSet = {
    id: "champions-regmd",
    displayName: "Pokémon Champions — Regulation M-D",
    shortLabel: "Champions Reg M-D",
    platform: "champions",
    ...CHAMPIONS_CALENDAR["M-D"],
    level: 50,
    teamSize: 6,
    bringCount: 4,
    enforceSpeciesClause: true,
    enforceItemClause: true,
    maxMoves: 4,
    // Linked as "Eligible Pokémon" from the official announcement. Until the
    // blob is ingested (fetch-champions-legality + upload-champions-legality),
    // loadRegulation() fails loudly rather than allowing every team.
    officialLegalityUrl:
        "https://web-view.app.pokemonchampions.jp/battle/pages/events/rs179440087330payxlf/en/pokemon.html",
    legalityKvKey: "champions-regmd:_legality",
    limitlessFormatId: "M-D",
    munchstatsFormatId: "championsdoubles",
    megaForms: CHAMPIONS_REGMD_MEGAS,
    // Every regulation since M-B has allowed several Mega Stones per team;
    // recheck against M-D's first ladder month.
    allowsMultipleMegaStones: true,
    bannedItems: [],
    moveOverrides: {},
};
