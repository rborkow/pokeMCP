/**
 * How current the connector's data is, for the admin dashboard: the weekly
 * in-game rankings, the monthly ladder statistics and the daily tournament
 * results. Each has its own schedule, so each has its own idea of late.
 *
 * Reads KV without the hour-long cache the tools use, so an upload shows here
 * within about a minute.
 */
import { getCurrentRegulation } from "./connector/formats.js";
import { SMOGON_SOURCE } from "./meta-history.js";
import { listMunchstatsRegulations, listRegulationStatsFormats } from "./regulations/registry.js";
import { MUNCHSTATS_KV_PREFIX } from "./stats.js";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The rankings job runs on Tuesdays and waits for approval, so allow a day over a week. */
const RANKINGS_LATE_MS = 8 * DAY_MS;
/** Smogon publishes in the first days of a month and our job runs on the 5th. */
const LADDER_DUE_DAY = 7;
/** Results are collected daily at 06:00 UTC. */
const TOURNAMENTS_LATE_MS = 30 * HOUR_MS;
/** A run takes a minute or two. One still open after this died without saying so. */
const RUN_LIMIT_MS = HOUR_MS;
/** Events are held every day, so a week without a new one means they are being missed. */
const EVENTS_LATE_MS = 7 * DAY_MS;

export type SourceProblem =
    /** Nothing stored. */
    | "missing"
    /** Past its schedule. */
    | "late"
    /** The last run failed or never finished. */
    | "failed"
    /** The job runs, but finds no recent events for the regulation in effect. */
    | "no_recent_events"
    /** KV or D1 could not be read. */
    | "unreadable";

export interface SourceStatus {
    problem: SourceProblem | null;
    /** What the newest data covers: a week or event date (YYYY-MM-DD) or a month (YYYY-MM). */
    latest: string | null;
    /** When it was last fetched or checked, ISO. */
    checkedAt: string | null;
}

const isLate = (iso: string | null, limitMs: number, now: number) => {
    const time = iso ? Date.parse(iso) : Number.NaN;
    return !(now - time <= limitMs);
};

export function assessRankings(fetchedAt: string | null, now: number): SourceStatus {
    return {
        problem: !fetchedAt ? "missing" : isLate(fetchedAt, RANKINGS_LATE_MS, now) ? "late" : null,
        latest: fetchedAt?.slice(0, 10) ?? null,
        checkedAt: fetchedAt,
    };
}

/** The newest month Smogon's data should cover by now, as YYYY-MM. */
export function expectedLadderMonth(now: number): string {
    const date = new Date(now);
    const back = date.getUTCDate() >= LADDER_DUE_DAY ? 1 : 2;
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1))
        .toISOString()
        .slice(0, 7);
}

export function assessLadder(
    row: { date: string | null; fetched_at: string | null } | null,
    now: number,
): SourceStatus {
    const latest = row?.date ?? null;
    return {
        problem: !latest ? "missing" : latest < expectedLadderMonth(now) ? "late" : null,
        latest,
        checkedAt: row?.fetched_at ?? null,
    };
}

export function assessTournaments(
    job: { started_at: string; status: string } | null,
    newestEvent: string | null,
    regulationStart: string,
    now: number,
): SourceStatus {
    const checkedAt = job?.started_at ?? null;
    let problem: SourceProblem | null = null;
    if (!job) problem = "missing";
    else if (
        job.status === "failed" ||
        (job.status === "running" && isLate(checkedAt, RUN_LIMIT_MS, now))
    ) {
        problem = "failed";
    } else if (isLate(checkedAt, TOURNAMENTS_LATE_MS, now)) problem = "late";
    // A regulation in its first week has not had time for results.
    else if (isLate(newestEvent ?? regulationStart, EVENTS_LATE_MS, now)) {
        problem = "no_recent_events";
    }
    return { problem, latest: newestEvent?.slice(0, 10) ?? null, checkedAt };
}

async function readable(source: string, read: () => Promise<SourceStatus>): Promise<SourceStatus> {
    try {
        return await read();
    } catch (error) {
        console.error(`[Admin] Could not read ${source} freshness:`, error);
        return { problem: "unreadable", latest: null, checkedAt: null };
    }
}

export async function getFreshness(env: Env, now = Date.now()) {
    const today = new Date(now).toISOString().slice(0, 10);
    const current = getCurrentRegulation(today);

    const [rankings, ladder, tournaments] = await Promise.all([
        readable("rankings", async () => {
            const [regulation] = listMunchstatsRegulations().sort((a, b) =>
                b.startDate.localeCompare(a.startDate),
            );
            const index = await env.POKEMON_STATS.get<{ info?: { fetchedAt?: string } }>(
                `${MUNCHSTATS_KV_PREFIX}:${regulation?.id}:_index`,
                { type: "json" },
            );
            return assessRankings(index?.info?.fetchedAt ?? null, now);
        }),
        readable("ladder", async () => {
            const formats = listRegulationStatsFormats();
            const row = await env.META_DB.prepare(
                "SELECT date, fetched_at FROM meta_snapshot WHERE source = ? " +
                    `AND format IN (${formats.map(() => "?").join(", ")}) ` +
                    "ORDER BY date DESC, fetched_at DESC LIMIT 1",
            )
                .bind(SMOGON_SOURCE, ...formats)
                .first<{ date: string; fetched_at: string }>();
            return assessLadder(row, now);
        }),
        readable("tournament", async () => {
            const job = await env.META_DB.prepare(
                "SELECT started_at, status FROM ingestion_job WHERE job_type = 'limitless-daily' " +
                    "ORDER BY started_at DESC LIMIT 1",
            ).first<{ started_at: string; status: string }>();
            const event = await env.META_DB.prepare(
                "SELECT event_date FROM tournament_event WHERE regulation_id = ? " +
                    "ORDER BY event_date DESC LIMIT 1",
            )
                .bind(current.id)
                .first<{ event_date: string }>();
            return assessTournaments(job, event?.event_date ?? null, current.startDate, now);
        }),
    ]);

    return { regulation: current.displayName, rankings, ladder, tournaments };
}
