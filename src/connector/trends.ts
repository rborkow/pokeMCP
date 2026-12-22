/**
 * Connector tools over the usage history (META_DB D1): one Pokémon's
 * trend, shifts between two snapshots, and momentum across several snapshots.
 *
 * Supports both monthly Smogon ladder snapshots (`source = "smogon-chaos"`,
 * percentage-based) and weekly MunchStats Champions in-game snapshots
 * (`source = "munchstats-champions"`, rank-based).
 */
import { toID } from "../data-loader.js";
import { rankedAs } from "../ingame-records.js";
import {
    computeMomentum,
    computeRankMomentum,
    computeRankShifts,
    computeShifts,
    ENTRY_THRESHOLD,
    getDates,
    getUsageSeries,
    type HistoryCadence,
    type HistorySource,
    hasDb,
    MIN_MOMENTUM_FALLBACK,
    MIN_MOMENTUM_HISTORY,
    MUNCHSTATS_SOURCE,
    RANK_ENTRY_THRESHOLD,
    resolveRange,
    SMOGON_SOURCE,
    snapshotPeriodIndex,
} from "../meta-history.js";
import { REGULATIONS } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { formatFields, resolveUsageRegulation } from "./formats.js";
import { canonicalPokemonName, unknownNameReason } from "./names.js";
import { findMegaForm, isKnownPokemon } from "./pokemon.js";
import { type Failure, fail, ok, round2, type ToolOutcome, toPercent } from "./types.js";

export interface RangeArgs {
    format?: string;
    from?: string;
    to?: string;
    months?: number;
}

type HistoryMetric = "usage" | "rank";

type History =
    | Failure
    | {
          ok: true;
          regulation: RegulationSet;
          statsId: string;
          dates: string[];
          source: HistorySource;
          cadence: HistoryCadence;
          metric: HistoryMetric;
      };

/** Resolve the format and load the snapshot dates it has history for. */
async function loadHistory(format: string | undefined, env: Env): Promise<History> {
    return loadRegulationHistory(resolveUsageRegulation(format), env);
}

async function loadRegulationHistory(regulation: RegulationSet, env: Env): Promise<History> {
    if (!regulation.showdownFormatId && !regulation.munchstatsFormatId) {
        return {
            ok: false,
            error:
                `Usage statistics for ${regulation.shortLabel} have not been published yet, ` +
                "so there is no history to analyse. Call list_formats to find a format that has them.",
            reason: "data_unavailable",
        };
    }
    if (!hasDb(env)) {
        return {
            ok: false,
            error: "Usage history is unavailable right now. Try again later.",
            reason: "data_unavailable",
        };
    }

    // Prefer weekly MunchStats Champions history while a regulation is active
    // (munchstatsFormatId is set) so ~3-month formats get 12-13 weekly points
    // instead of 2-3 monthly Smogon dumps. Once a regulation rotates, removing
    // munchstatsFormatId falls back to Smogon's monthly archive.
    const munchDates = regulation.munchstatsFormatId
        ? await getDates(env, regulation.id, MUNCHSTATS_SOURCE)
        : [];
    if (munchDates.length >= 2 || (munchDates.length > 0 && !regulation.showdownFormatId)) {
        return {
            ok: true,
            regulation,
            statsId: regulation.id,
            dates: munchDates,
            source: MUNCHSTATS_SOURCE,
            cadence: "weekly",
            metric: "rank",
        };
    }

    if (regulation.showdownFormatId) {
        const smogonDates = await getDates(env, regulation.showdownFormatId, SMOGON_SOURCE);
        if (smogonDates.length > 0) {
            return {
                ok: true,
                regulation,
                statsId: regulation.showdownFormatId,
                dates: smogonDates,
                source: SMOGON_SOURCE,
                cadence: "monthly",
                metric: "usage",
            };
        }
    }

    if (munchDates.length > 0) {
        return {
            ok: true,
            regulation,
            statsId: regulation.id,
            dates: munchDates,
            source: MUNCHSTATS_SOURCE,
            cadence: "weekly",
            metric: "rank",
        };
    }

    if (!regulation.showdownFormatId) {
        return {
            ok: false,
            error:
                `Usage statistics for ${regulation.shortLabel} have not been published yet, ` +
                "so there is no history to analyse. Call list_formats to find a format that has them.",
            reason: "data_unavailable",
        };
    }

    return {
        ok: false,
        error:
            `No monthly usage history is recorded for ${regulation.shortLabel} yet. ` +
            "Use get_top_usage for the current month's ranking.",
        reason: "insufficient_history",
    };
}

/**
 * History for the tools that compare snapshots. A regulation has a single one for its first
 * week or two, which is when people ask what is changing, so they get the newest earlier
 * regulation that can be compared, and `notice` says so. A caller who named dates asked about
 * those dates, so they get this regulation's own answer.
 */
async function loadComparableHistory(
    args: RangeArgs,
    env: Env,
): Promise<{ history: History; notice?: string; requested?: RegulationSet }> {
    const history = await loadHistory(args.format, env);
    if (history.ok === false || args.from || args.to) return { history };
    if (history.dates.length >= MIN_MOMENTUM_FALLBACK) return { history };
    const { regulation, cadence } = history;
    const earlier = REGULATIONS.filter((r) => r.startDate < regulation.startDate).sort((a, b) =>
        b.startDate.localeCompare(a.startDate),
    );
    for (const candidate of earlier) {
        const older = await loadRegulationHistory(candidate, env);
        if (older.ok === false || older.dates.length < MIN_MOMENTUM_FALLBACK) continue;
        const unit = cadence === "weekly" ? "week" : "month";
        const ended = regulation.endDate && Date.parse(regulation.endDate) < Date.now();
        const which =
            candidate === earlier[0]
                ? "the regulation before it"
                : "the newest earlier regulation with enough data";
        return {
            history: older,
            requested: regulation,
            notice:
                `${regulation.shortLabel} has only one ${unit} of data` +
                `${ended ? "" : " so far"}, so this shows ${candidate.shortLabel}, ${which}. ` +
                "Pokémon and rules changed " +
                "between them, so don't read these as current trends.",
        };
    }
    return { history };
}

const signed = (points: number) => `${points >= 0 ? "+" : ""}${points}`;
const windowSnapshots = (months: number | undefined, cadence: HistoryCadence) =>
    months && months > 0 ? (cadence === "weekly" ? months * 4 : months) : undefined;

// --- get_usage_trend ---

export async function getUsageTrend(
    args: RangeArgs & { pokemon: string },
    env: Env,
): Promise<ToolOutcome> {
    const history = await loadHistory(args.format, env);
    if (history.ok === false) return fail(history.error, history.reason);
    const { regulation, statsId, dates, source, cadence, metric } = history;

    const { from, to } = resolveRange(
        dates,
        { ...args, window: windowSnapshots(args.months, cadence) },
        12,
        cadence,
    );
    const requested = canonicalPokemonName(args.pokemon);
    // The game ranks a Mega Evolution together with its base Pokémon.
    const mega = metric === "rank" ? findMegaForm(requested) : undefined;
    const rows = await getUsageSeries(
        env,
        statsId,
        toID(mega ? rankedAs(mega) : requested),
        from,
        to,
        source,
    );
    if (rows.length === 0) {
        return fail(
            `${args.pokemon} has no recorded usage in ${regulation.shortLabel} between ${from} ` +
                `and ${to}. Check the spelling${metric === "rank" ? "" : ' (Mega Evolutions are listed separately, for example "Charizard-Mega-Y")'}, ` +
                "or call get_top_usage to see which Pokémon are used.",
            isKnownPokemon(args.pokemon) ? "no_usage" : unknownNameReason("pokemon", args.pokemon),
        );
    }

    const points = rows.map((r) => ({
        month: r.date,
        usagePercent: toPercent(r.usage),
        rank: r.rank,
    }));
    const first = points[0];
    const last = points[points.length - 1];
    const name = rows[rows.length - 1].display_name;

    if (metric === "rank") {
        const bestRank = points.reduce((best, p) => (p.rank < best.rank ? p : best));
        const netRankChange = first.rank - last.rank;
        const data = {
            pokemon: name,
            ...formatFields(regulation),
            source,
            cadence,
            metric,
            from,
            to,
            points,
            netChangePoints: 0,
            netRankChange,
            peak: { month: bestRank.month, usagePercent: 0 },
            peakRank: { date: bestRank.month, rank: bestRank.rank },
        };
        const text = [
            `**${name} rank trend — ${regulation.shortLabel}** (${from} to ${to}, weekly via MunchStats)`,
            "",
            "| Week | Rank |",
            "|---|---|",
            ...points.map((p) => `| ${p.month} | #${p.rank} |`),
            "",
            `Net rank change: ${signed(netRankChange)} (#${first.rank} → #${last.rank}). ` +
                `Peak: #${bestRank.rank} on ${bestRank.month}.`,
            ...(mega
                ? [`The game ranks ${name} together with its Mega Evolutions, so this covers both.`]
                : []),
        ].join("\n");
        return ok(data, text);
    }

    const peak = points.reduce((best, p) => (p.usagePercent > best.usagePercent ? p : best));
    const data = {
        pokemon: name,
        ...formatFields(regulation),
        from,
        to,
        points,
        netChangePoints: round2(last.usagePercent - first.usagePercent),
        peak: { month: peak.month, usagePercent: peak.usagePercent },
    };
    const text = [
        `**${name} usage — ${regulation.shortLabel}** (${from} to ${to})`,
        "",
        "| Month | Usage | Rank |",
        "|---|---|---|",
        ...points.map((p) => `| ${p.month} | ${p.usagePercent}% | #${p.rank} |`),
        "",
        `Net change: ${signed(data.netChangePoints)} percentage points. ` +
            `Peak: ${peak.usagePercent}% in ${peak.month}.`,
    ].join("\n");
    return ok(data, text);
}

// --- get_meta_shifts ---

export async function getMetaShifts(
    args: RangeArgs & { limit?: number },
    env: Env,
): Promise<ToolOutcome> {
    const { history, notice, requested } = await loadComparableHistory(args, env);
    if (history.ok === false) return fail(history.error, history.reason);
    const { regulation, statsId, dates, source, cadence, metric } = history;
    const lead = notice ? [notice, ""] : [];
    // The published output schema has no field for the notice, and a client may read only the
    // structured data, so the regulation's name there says it was substituted.
    const fields = formatFields(regulation);
    const shown = notice
        ? {
              ...fields,
              formatName: `${fields.formatName} (shown instead of ${requested.shortLabel})`,
          }
        : fields;

    const defaultWindow = cadence === "weekly" ? 4 : 3;
    const { from, to } = resolveRange(
        dates,
        { ...args, window: windowSnapshots(args.months, cadence) },
        defaultWindow,
        cadence,
    );
    if (from === to) {
        const unit = cadence === "weekly" ? "weeks" : "months";
        return fail(
            `Comparing ${unit} needs two snapshots, and ${regulation.shortLabel} has ` +
                `${dates.length === 1 ? `only ${dates[0]}` : "none that differ in the requested range"}. ` +
                "Use get_top_usage for the current ranking.",
            "insufficient_history",
        );
    }

    const limit = args.limit ?? 10;
    const section = (title: string, lines: string[]) => [
        "",
        title,
        ...(lines.length ? lines : ["- none"]),
    ];

    if (metric === "rank") {
        const shifts = await computeRankShifts(env, statsId, from, to, limit, source);
        const rankMover = (m: (typeof shifts.risers)[number]) => ({
            name: m.name,
            changePoints: 0,
            fromPercent: 0,
            toPercent: 0,
            rank: m.toRank,
            fromRank: m.fromRank,
            rankChange: m.rankDelta,
        });
        const data = {
            ...shown,
            source,
            cadence,
            metric,
            from,
            to,
            risers: shifts.risers.map(rankMover),
            fallers: shifts.fallers.map(rankMover),
            newEntrants: shifts.entrants.map((r) => ({
                name: r.display_name,
                usagePercent: 0,
                rank: r.rank,
            })),
            dropouts: shifts.dropouts.map((r) => ({
                name: r.display_name,
                previousUsagePercent: 0,
                previousRank: r.rank,
            })),
        };
        const moverLine = (m: (typeof data.risers)[number]) =>
            `- ${m.name}: ${signed(m.rankChange)} ranks (#${m.fromRank} → #${m.rank})`;
        const text = [
            ...lead,
            `**Rank shifts — ${regulation.shortLabel}** (${from} to ${to}, weekly via MunchStats)`,
            ...section("Risers:", data.risers.map(moverLine)),
            ...section("Fallers:", data.fallers.map(moverLine)),
            ...section(
                `New top-${RANK_ENTRY_THRESHOLD} entrants (absent in ${from}):`,
                data.newEntrants.map((e) => `- ${e.name}: #${e.rank}`),
            ),
            ...section(
                `Dropouts (was top ${RANK_ENTRY_THRESHOLD} in ${from}, absent in ${to}):`,
                data.dropouts.map((d) => `- ${d.name}: was #${d.previousRank}`),
            ),
        ].join("\n");
        return ok(data, text);
    }

    const shifts = await computeShifts(env, statsId, from, to, limit, source);
    const mover = (m: (typeof shifts.risers)[number]) => ({
        name: m.name,
        changePoints: round2((m.toU - m.fromU) * 100),
        fromPercent: toPercent(m.fromU),
        toPercent: toPercent(m.toU),
        rank: m.toRank,
    });
    const data = {
        ...shown,
        from,
        to,
        risers: shifts.risers.map(mover),
        fallers: shifts.fallers.map(mover),
        newEntrants: shifts.entrants.map((r) => ({
            name: r.display_name,
            usagePercent: toPercent(r.usage),
            rank: r.rank,
        })),
        dropouts: shifts.dropouts.map((r) => ({
            name: r.display_name,
            previousUsagePercent: toPercent(r.usage),
        })),
    };

    const moverLine = (m: (typeof data.risers)[number]) =>
        `- ${m.name}: ${signed(m.changePoints)} points (${m.fromPercent}% → ${m.toPercent}%), now #${m.rank}`;
    const threshold = toPercent(ENTRY_THRESHOLD);
    const text = [
        ...lead,
        `**Usage shifts — ${regulation.shortLabel}** (${from} to ${to})`,
        ...section("Risers:", data.risers.map(moverLine)),
        ...section("Fallers:", data.fallers.map(moverLine)),
        ...section(
            `New entrants (at least ${threshold}% usage, absent in ${from}):`,
            data.newEntrants.map((e) => `- ${e.name}: ${e.usagePercent}% (#${e.rank})`),
        ),
        ...section(
            `Dropouts (had at least ${threshold}% usage, absent in ${to}):`,
            data.dropouts.map((d) => `- ${d.name}: was ${d.previousUsagePercent}%`),
        ),
    ].join("\n");
    return ok(data, text);
}

// --- get_usage_momentum ---

export async function getUsageMomentum(
    args: RangeArgs & { limit?: number },
    env: Env,
): Promise<ToolOutcome> {
    const { history, notice } = await loadComparableHistory(args, env);
    if (history.ok === false) return fail(history.error, history.reason);
    const { regulation, statsId, dates, source, cadence, metric } = history;
    const lead = notice ? [notice, ""] : [];

    const unitSingular = cadence === "weekly" ? "week" : "month";
    const unitPlural = cadence === "weekly" ? "weeks" : "months";
    const cadenceAdj = cadence === "weekly" ? "weekly" : "monthly";
    const defaultWindow = cadence === "weekly" ? 8 : 6;

    const { from, to, inRange } = resolveRange(
        dates,
        { ...args, window: windowSnapshots(args.months, cadence) },
        defaultWindow,
        cadence,
    );
    if (inRange.length < MIN_MOMENTUM_FALLBACK) {
        return fail(
            `Momentum needs at least ${MIN_MOMENTUM_FALLBACK} ${cadenceAdj} snapshots, and ` +
                `${regulation.shortLabel} has ${inRange.length} between ${from} and ${to}. ` +
                "Widen the range, or use get_top_usage for the current ranking.",
            "insufficient_history",
        );
    }
    // A new regulation has two snapshots early on. Rather than refuse, report
    // the straight change between them and say so.
    const twoPoint = inRange.length < MIN_MOMENTUM_HISTORY;

    const limit = args.limit ?? 10;
    const minPoints = twoPoint ? MIN_MOMENTUM_FALLBACK : MIN_MOMENTUM_HISTORY;
    const span = Math.max(
        1,
        snapshotPeriodIndex(inRange[inRange.length - 1], cadence) -
            snapshotPeriodIndex(inRange[0], cadence),
    );
    const twoPointNote = twoPoint
        ? `Only two ${cadenceAdj} snapshots (${from} and ${to}), so these are the straight changes ` +
          "between them, not fitted trends. Speeding up and volatility need " +
          `${MIN_MOMENTUM_HISTORY} ${unitPlural} and are left out.`
        : undefined;
    const note = [notice, twoPointNote].filter(Boolean).join(" ") || undefined;
    const section = (title: string, lines: string[]) => [
        "",
        title,
        ...(lines.length ? lines : ["- none"]),
    ];

    if (metric === "rank") {
        const metrics = await computeRankMomentum(env, statsId, from, to, minPoints, source);
        const entry = (m: (typeof metrics)[number]) => ({
            name: m.name,
            slopePointsPerMonth: 0,
            slopeRanksPerPeriod: round2(twoPoint ? m.delta / span : m.slope),
            usagePercent: 0,
            rank: m.latest,
            accelerating: m.slope >= 0 ? m.acceleration > 0 : m.acceleration < 0,
        });
        const data = {
            ...formatFields(regulation),
            source,
            cadence,
            metric,
            from,
            to,
            snapshots: inRange.length,
            ...(note ? { note } : {}),
            rising: metrics
                .filter((m) => m.slope > 0)
                .sort((a, b) => b.slope - a.slope)
                .slice(0, limit)
                .map(entry),
            declining: metrics
                .filter((m) => m.slope < 0)
                .sort((a, b) => a.slope - b.slope)
                .slice(0, limit)
                .map(entry),
            volatile: (twoPoint ? [] : [...metrics])
                .sort((a, b) => b.volatility - a.volatility)
                .slice(0, limit)
                .map((m) => ({
                    name: m.name,
                    volatilityPoints: 0,
                    volatilityRanks: round2(m.volatility),
                    usagePercent: 0,
                    rank: m.latest,
                })),
        };
        const trendLine = (m: (typeof data.rising)[number]) =>
            `- ${m.name}: ${signed(m.slopeRanksPerPeriod)} ranks/${unitSingular}, now #${m.rank}` +
            `${m.accelerating ? " (speeding up)" : ""}`;
        const text = [
            ...lead,
            `**Rank momentum — ${regulation.shortLabel}** (${from} to ${to}, ${inRange.length} weekly snapshots via MunchStats)`,
            twoPointNote ??
                "Descriptive rank trends fitted to past weekly in-game rankings, not forecasts.",
            ...section("Rising:", data.rising.map(trendLine)),
            ...section("Declining:", data.declining.map(trendLine)),
            ...(twoPoint
                ? []
                : section(
                      "Most volatile:",
                      data.volatile.map(
                          (v) =>
                              `- ${v.name}: ±${v.volatilityRanks} ranks/${unitSingular}, now #${v.rank}`,
                      ),
                  )),
        ].join("\n");
        return ok(data, text);
    }

    const metrics = await computeMomentum(env, statsId, from, to, minPoints, source);
    const entry = (m: (typeof metrics)[number]) => ({
        name: m.name,
        slopePointsPerMonth: round2((twoPoint ? m.delta / span : m.slope) * 100),
        usagePercent: toPercent(m.latest),
        // Steepening in the direction of travel: a decline that is slowing
        // has positive acceleration but is not "accelerating".
        accelerating: m.slope >= 0 ? m.acceleration > 0 : m.acceleration < 0,
    });
    const data = {
        ...formatFields(regulation),
        from,
        to,
        snapshots: inRange.length,
        ...(note ? { note } : {}),
        rising: metrics
            .filter((m) => m.slope > 0)
            .sort((a, b) => b.slope - a.slope)
            .slice(0, limit)
            .map(entry),
        declining: metrics
            .filter((m) => m.slope < 0)
            .sort((a, b) => a.slope - b.slope)
            .slice(0, limit)
            .map(entry),
        volatile: (twoPoint ? [] : [...metrics])
            .sort((a, b) => b.volatility - a.volatility)
            .slice(0, limit)
            .map((m) => ({
                name: m.name,
                volatilityPoints: round2(m.volatility * 100),
                usagePercent: toPercent(m.latest),
            })),
    };

    const trendLine = (m: (typeof data.rising)[number]) =>
        `- ${m.name}: ${signed(m.slopePointsPerMonth)} points/month, now ${m.usagePercent}%` +
        `${m.accelerating ? " (speeding up)" : ""}`;
    const text = [
        ...lead,
        `**Usage momentum — ${regulation.shortLabel}** (${from} to ${to}, ${inRange.length} monthly snapshots)`,
        twoPointNote ?? "Descriptive trends fitted to past monthly usage, not forecasts.",
        ...section("Rising:", data.rising.map(trendLine)),
        ...section("Declining:", data.declining.map(trendLine)),
        ...(twoPoint
            ? []
            : section(
                  "Most volatile:",
                  data.volatile.map(
                      (v) =>
                          `- ${v.name}: ±${v.volatilityPoints} points/month, now ${v.usagePercent}%`,
                  ),
              )),
    ].join("\n");
    return ok(data, text);
}
