import { resolveEventRegulation } from "../../../../src/tournaments/event-regulation";
import eventsIndex from "@/data/events/index.json";
import type { TeamPokemon } from "@/types/pokemon";

/**
 * Tournament recap page data, written by scripts/generate-reports.ts from the
 * Limitless cache (src/cached-tournaments/). One JSON per event under
 * src/data/events/{slug}/{event-slug}.json, indexed by index.json.
 */
export interface EventTeamSlot {
    id: string;
    name: string;
    item: string | null;
    ability: string | null;
    moves: string[];
    nature: string | null;
}

export interface EventPlacing {
    placing: number;
    player: string;
    country: string | null;
    record: { wins: number; losses: number; ties: number } | null;
    team: EventTeamSlot[];
}

export interface EventUsageRow {
    id: string;
    name: string;
    count: number;
    pct: number;
    /** Ladder usage fraction at generation time; null if below the mon-page cutoff. */
    ladderUsage: number | null;
}

export interface EventPageData {
    id?: string;
    sourceFormat?: string;
    /** Absent in legacy records, null if no comparable snapshot was loaded. */
    ladderRegulationId?: string | null;
    slug: string;
    name: string;
    date: string;
    players: number;
    format: string;
    regulationLabel: string;
    source: string;
    sourceUrl: string;
    attribution: string;
    topCut: EventPlacing[];
    topCutUsage: { id: string; name: string; count: number; pct: number }[];
    usageComparison: EventUsageRow[];
}

/** Correct verified legacy badges and drop precomputed rates from the wrong ladder. */
export function normalizeEventRegulation(event: EventPageData): EventPageData {
    const { format, comparable } = resolveEventRegulation({
        ...event,
        format: event.sourceFormat ?? event.format,
    });
    const corrected = format !== event.format;
    const expectedRegulationId = `champions-reg${format.replace("-", "").toLowerCase()}`;
    const ladderMatches =
        event.ladderRegulationId === undefined
            ? !corrected
            : event.ladderRegulationId === expectedRegulationId;
    if (comparable && ladderMatches && !corrected) return event;
    return {
        ...event,
        format,
        regulationLabel: corrected
            ? `Pokémon Champions — Regulation ${format}`
            : event.regulationLabel,
        usageComparison:
            comparable && ladderMatches
                ? event.usageComparison
                : event.usageComparison.map((row) => ({ ...row, ladderUsage: null })),
    };
}

export interface EventIndexEntry {
    slug: string;
    name: string;
    date: string;
    players: number;
    format: string;
    regulationLabel: string;
}

export function getEventsIndex(): Record<string, EventIndexEntry[]> {
    return eventsIndex as Record<string, EventIndexEntry[]>;
}

export function getEventParams(): { slug: string; event: string }[] {
    return Object.entries(getEventsIndex()).flatMap(([slug, events]) =>
        events.map((event) => ({ slug, event: event.slug })),
    );
}

export function hasEventPage(slug: string, eventSlug: string): boolean {
    return getEventsIndex()[slug]?.some((event) => event.slug === eventSlug) ?? false;
}

export function getEventCategory(eventSlug: string): string | null {
    return (
        Object.entries(getEventsIndex()).find(([, events]) =>
            events.some((event) => event.slug === eventSlug),
        )?.[0] ?? null
    );
}

export async function getEventBySlug(eventSlug: string): Promise<EventPageData | null> {
    const category = getEventCategory(eventSlug);
    if (!category) return null;
    const data = await import(`@/data/events/${category}/${eventSlug}.json`);
    return normalizeEventRegulation(data.default as EventPageData);
}

/** A top-cut placing's published team sheet, in the shape the lineup components take. */
export function eventPlacingToPokemon(placing: EventPlacing): TeamPokemon[] {
    return placing.team.map((slot) => ({
        pokemon: slot.name,
        moves: slot.moves,
        ability: slot.ability ?? undefined,
        item: slot.item ?? undefined,
        nature: slot.nature ?? undefined,
        level: 50,
    }));
}
