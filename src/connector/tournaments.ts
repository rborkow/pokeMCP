/**
 * The connector tool over tournament results (META_DB D1): top-cut teams from the public
 * events the daily job collects from Limitless (src/tournaments/ingestion.ts).
 *
 * Event names, items and the rest are text other people typed. Items, abilities, moves and
 * natures are returned only when they are ones the game has, by the game's own name; an event's
 * name is cleaned and quoted. Players' names are stored but never returned.
 */
import { BoundedTtlCache } from "../bounded-cache.js";
import { getAbility, getItem, getMove, toID } from "../data-loader.js";
import { rankedAs } from "../ingame-records.js";
import { hasDb } from "../meta-history.js";
import { REGULATIONS } from "../regulations/registry.js";
import type { RegulationSet } from "../regulations/types.js";
import { resolveEventRegulation } from "../tournaments/event-regulation.js";
import { formatFields, resolveRegulation } from "./formats.js";
import { isKnownPokemon, pokemonNotFound, resolvePokemon } from "./pokemon.js";
import { fail, ok, round2, type ToolOutcome } from "./types.js";

export const DEFAULT_TEAM_LIMIT = 5;
export const MAX_TEAM_LIMIT = 15;
/** Newest events read per regulation: about a month of them, and a few hundred teams. */
const MAX_EVENTS = 40;
/** Rows read before sorting by regulation: far more than one regulation's dates have held. */
const MAX_WINDOW_EVENTS = 1_000;
const COMMON_LIMIT = 12;
const DAY_MS = 24 * 60 * 60 * 1_000;
const EVENT_URL = /^https:\/\/play\.limitlesstcg\.com\/tournament\/[A-Za-z0-9_-]+$/;

interface EventRow {
    id: string;
    name: string;
    event_date: string;
    players: number;
    format: string;
    source_format: string | null;
    source_url: string;
}
interface TeamRow {
    event_id: string;
    placing: number;
    record_json: string | null;
    team_json: string;
}
interface TeamPokemon {
    name: string;
    item?: string;
    ability?: string;
    nature?: string;
    moves: string[];
}
interface TournamentTeam {
    event: string;
    date: string;
    players: number;
    placing: number;
    record?: { wins: number; losses: number; ties: number };
    sourceUrl?: string;
    pokemon: TeamPokemon[];
}
interface Results {
    events: { id: string; date: string }[];
    teams: TournamentTeam[];
}

// New results arrive once a day, and a cold read here takes two trips to D1.
const cache = new BoundedTtlCache<Results>(6, 30 * 60 * 1_000);

/** One line of plain text: no control characters, line breaks, markup or runaway length. */
export function cleanText(value: unknown, max = 60): string {
    if (typeof value !== "string") return "";
    return value
        .replace(/[\p{C}\p{Z}]+/gu, " ")
        .replace(/[<>[\]`*_|\\"“”]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
        .trim();
}

/** Stands in for a value that names nothing in the game, so a team never looks complete when it isn't. */
const UNRECOGNIZED = "not recognized";
const NATURES = new Set(
    (
        "Hardy Lonely Brave Adamant Naughty Bold Docile Relaxed Impish Lax Timid Hasty Serious " +
        "Jolly Naive Modest Mild Quiet Bashful Rash Calm Gentle Sassy Careful Quirky"
    ).split(" "),
);
/** Mega Stones new to Champions, which the bundled item data lacks. */
const STONES = new Map(
    REGULATIONS.flatMap((r) => r.megaForms).map((f) => [toID(f.megaStone), f.megaStone]),
);

/** The game's own name for what a team sheet says, never the text itself. */
function gameName(value: unknown, find: (id: string) => string | undefined): string {
    const id = typeof value === "string" ? toID(value) : "";
    if (!id || id === "noitem") return "";
    return find(id) ?? UNRECOGNIZED;
}
const itemName = (id: string) => getItem(id)?.name ?? STONES.get(id);
const abilityName = (id: string) => getAbility(id)?.name;
const moveName = (id: string) => getMove(id)?.name;
const natureName = (id: string) => [...NATURES].find((n) => toID(n) === id);

function parseJson(text: string | null): unknown {
    try {
        return text ? JSON.parse(text) : null;
    } catch {
        return null;
    }
}

function readTeam(json: string): TeamPokemon[] {
    const slots = parseJson(json);
    if (!Array.isArray(slots)) return [];
    return slots.slice(0, 6).flatMap((slot) => {
        // Limitless ids are Showdown-shaped where its display names are not.
        // resolvePokemon returns an invented "<Pokémon>-Mega" as typed, so ask isKnownPokemon first.
        const known = (value: unknown) => {
            const typed = cleanText(value);
            return isKnownPokemon(typed) ? resolvePokemon(typed)?.name : undefined;
        };
        const name = known(slot?.id) || known(slot?.name) || UNRECOGNIZED;
        const moves = Array.isArray(slot?.moves) ? slot.moves : [];
        const item = gameName(slot?.item, itemName);
        const ability = gameName(slot?.ability, abilityName);
        const nature = gameName(slot?.nature, natureName);
        return [
            {
                name,
                ...(item ? { item } : {}),
                ...(ability ? { ability } : {}),
                ...(nature ? { nature } : {}),
                moves: moves
                    .slice(0, 4)
                    .map((m: unknown) => gameName(m, moveName))
                    .filter(Boolean),
            },
        ];
    });
}

function readRecord(json: string | null) {
    const record = parseJson(json) as Record<string, unknown> | null;
    const [wins, losses, ties] = [record?.wins, record?.losses, record?.ties];
    return [wins, losses, ties].every(Number.isInteger)
        ? { wins: wins as number, losses: losses as number, ties: ties as number }
        : undefined;
}

/** A regulation's newest events and their top-cut teams. */
async function loadResults(regulation: RegulationSet, env: Env): Promise<Results> {
    const cached = cache.get(regulation.id);
    if (cached) return cached;

    // An event's regulation is decided the way the website does it, from its badge, title and
    // date, so read by date and sort them here rather than trust the stored id.
    const from = new Date(Date.parse(regulation.startDate) - DAY_MS).toISOString();
    const to = regulation.endDate
        ? new Date(Date.parse(regulation.endDate) + 2 * DAY_MS).toISOString()
        : "9999";
    const rows = await env.META_DB.prepare(
        "SELECT id, name, event_date, players, format, source_url, " +
            "json_extract(data_json, '$.sourceFormat') AS source_format FROM tournament_event " +
            "WHERE event_date >= ? AND event_date <= ? ORDER BY event_date DESC LIMIT ?",
    )
        .bind(from, to, MAX_WINDOW_EVENTS)
        .all<EventRow>();
    const events = (rows.results ?? [])
        .filter((row) => {
            const { format, comparable } = resolveEventRegulation({
                id: row.id,
                name: row.name,
                date: row.event_date,
                format: row.source_format ?? row.format,
            });
            return comparable && format === regulation.limitlessFormatId;
        })
        .slice(0, MAX_EVENTS);
    if (events.length === 0) return { events: [], teams: [] };

    const placings = await env.META_DB.prepare(
        "SELECT event_id, placing, record_json, team_json FROM tournament_team " +
            `WHERE event_id IN (${events.map(() => "?").join(", ")})`,
    )
        .bind(...events.map((event) => event.id))
        .all<TeamRow>();
    const byId = new Map(events.map((event) => [event.id, event]));
    const teams = (placings.results ?? []).flatMap((row): TournamentTeam[] => {
        const event = byId.get(row.event_id);
        const pokemon = readTeam(row.team_json);
        if (!event || pokemon.length === 0) return [];
        const record = readRecord(row.record_json);
        return [
            {
                event: cleanText(event.name, 80) || "Unnamed event",
                date: event.event_date.slice(0, 10),
                players: event.players,
                placing: row.placing,
                ...(record ? { record } : {}),
                ...(EVENT_URL.test(event.source_url) ? { sourceUrl: event.source_url } : {}),
                pokemon,
            },
        ];
    });
    // The best finishes first, newest first among equals: the top five are recent winners.
    teams.sort((a, b) => a.placing - b.placing || b.date.localeCompare(a.date));
    const results = {
        events: events.map((e) => ({ id: e.id, date: e.event_date.slice(0, 10) })),
        teams,
    };
    cache.set(regulation.id, results);
    return results;
}

export async function getTournamentTeams(
    args: { pokemon?: string; format?: string; limit?: number },
    env: Env,
): Promise<ToolOutcome> {
    const wanted = args.pokemon ? resolvePokemon(args.pokemon) : undefined;
    // resolvePokemon also accepts Megas that don't exist, which no team can have.
    if (args.pokemon && (!wanted || !isKnownPokemon(args.pokemon)))
        return fail(pokemonNotFound(args.pokemon), "unknown_pokemon");
    if (!hasDb(env)) {
        return fail(
            "Tournament results are unavailable right now. Try again later.",
            "data_unavailable",
        );
    }

    const requested = resolveRegulation(args.format);
    let regulation = requested;
    let results = await loadResults(requested, env);
    if (results.teams.length === 0) {
        // A regulation's first events take a few days to finish and be collected.
        const earlier = REGULATIONS.filter((r) => r.startDate < requested.startDate).sort((a, b) =>
            b.startDate.localeCompare(a.startDate),
        )[0];
        const older = earlier && (await loadResults(earlier, env));
        if (!older?.teams.length) {
            return fail(
                `No tournament results are recorded for ${requested.shortLabel} yet. ` +
                    "Call list_formats to find another format, or get_top_usage for its ranking.",
                "insufficient_history",
            );
        }
        regulation = earlier;
        results = older;
    }
    const notice =
        regulation === requested
            ? undefined
            : `No tournament results are recorded for ${requested.shortLabel} yet, so these are ` +
              `from ${regulation.shortLabel}, the regulation before it. Check a team with ` +
              "validate_team before using it.";

    // A team sheet lists the Pokémon holding its stone, not the Mega Evolution.
    const stone = wanted?.mega ? toID(wanted.mega.megaStone) : undefined;
    // Floette-Mega's is Floette-Eternal, listed under either name.
    const species = new Set(
        wanted?.mega
            ? [toID(wanted.mega.basePokemon), toID(rankedAs(wanted.mega))]
            : [toID(wanted?.species.name ?? "")],
    );
    const isWanted = (p: TeamPokemon) =>
        species.has(toID(p.name)) && (!stone || toID(p.item ?? "") === stone);
    const matched = wanted
        ? results.teams.filter((team) => team.pokemon.some(isWanted))
        : results.teams;
    const eventCount = results.events.length;
    const scope = `${eventCount} ${regulation.shortLabel} ${eventCount === 1 ? "event" : "events"}`;
    // "None" is an answer, not a failure, and hosts count an error against the tool. It goes in
    // `notice` and the text: clients may hold an older schema that refuses a new field.
    const none =
        wanted && matched.length === 0
            ? `${wanted.name} is on none of the ${results.teams.length} top-cut teams recorded from ` +
              `${scope}. Call this without a Pokémon to see the teams that are, or ` +
              "get_pokemon_usage for its usage."
            : undefined;

    const counts = new Map<string, number>();
    for (const team of matched) {
        for (const name of new Set(team.pokemon.map((p) => p.name))) {
            if (name === UNRECOGNIZED) continue;
            if (wanted && species.has(toID(name))) continue;
            counts.set(name, (counts.get(name) ?? 0) + 1);
        }
    }
    const commonPokemon = [...counts.entries()]
        .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
        .slice(0, COMMON_LIMIT)
        .map(([name, count]) => ({
            name,
            teams: count,
            percent: round2((count / matched.length) * 100),
        }));
    const teams = matched.slice(0, args.limit ?? DEFAULT_TEAM_LIMIT);
    const dates = results.events.map((event) => event.date).sort();
    const data = {
        ...formatFields(regulation),
        ...(notice || none ? { notice: [notice, none].filter(Boolean).join(" ") } : {}),
        ...(wanted ? { pokemon: wanted.name } : {}),
        from: dates[0],
        to: dates[dates.length - 1],
        eventCount,
        topCutTeams: results.teams.length,
        matchingTeams: matched.length,
        commonPokemon,
        teams,
        source: "Limitless (play.limitlesstcg.com)",
    };

    const describe = (p: TeamPokemon) =>
        `  - ${p.name}${p.item ? ` @ ${p.item}` : ""}` +
        `${[p.ability, p.nature].filter(Boolean).length ? ` (${[p.ability, p.nature].filter(Boolean).join(", ")})` : ""}` +
        `${p.moves.length ? `: ${p.moves.join(", ")}` : ""}`;
    if (none) {
        const covered = `Events from ${data.from} to ${data.to}. Data via Limitless (play.limitlesstcg.com).`;
        return ok(data, [...(notice ? [notice, ""] : []), none, "", covered].join("\n"));
    }
    const text = [
        ...(notice ? [notice, ""] : []),
        `**Top-cut teams${wanted ? ` with ${wanted.name}` : ""} — ${regulation.shortLabel}**`,
        `${matched.length} of ${results.teams.length} top-cut teams, from ${scope} with 48 or more ` +
            `players (${data.from} to ${data.to}).`,
        "",
        wanted ? "Most common partners:" : "Most common Pokémon:",
        ...commonPokemon.map((p) => `- ${p.name}: ${p.teams} teams (${p.percent}%)`),
        "",
        "Best finishes, newest first:",
        ...teams.flatMap((team) => [
            `- #${team.placing} at "${team.event}", ${team.date}, ${team.players} players` +
                `${team.record ? `, ${team.record.wins}-${team.record.losses}-${team.record.ties}` : ""}` +
                `${team.sourceUrl ? ` (${team.sourceUrl})` : ""}`,
            ...team.pokemon.map(describe),
        ]),
        "",
        "Shares are of top-cut teams, not win rates. Stat points aren't published. " +
            "Data via Limitless (play.limitlesstcg.com).",
    ].join("\n");
    return ok(data, text);
}
