/** `structuredContent` of the compare_speed tool (see its outputSchema). */
export interface SpeedEntry {
    /** Position of this entry in the request's `pokemon` list, from 0. */
    slot: number;
    pokemon: string;
    /** Speed after every modifier. */
    speed: number;
    /** Speed stat before modifiers. */
    speedStat: number;
    nature: string;
    speedStatPoints: number;
    ability: string;
    item: string | null;
    conditions: string[];
}

export interface SpeedLadderData {
    format?: string;
    formatName?: string;
    trickRoom: boolean;
    /** First to move first. */
    order: SpeedEntry[];
    /** Groups with equal Speed, by name. The view groups by slot instead. */
    ties: string[][];
    conditions: string[];
    assumptions: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null;
const isStrings = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === "string");
const isEntry = (value: unknown): boolean =>
    isObject(value) &&
    Number.isInteger(value.slot) &&
    (value.slot as number) >= 0 &&
    typeof value.pokemon === "string" &&
    Number.isFinite(value.speed) &&
    Number.isFinite(value.speedStat) &&
    typeof value.nature === "string" &&
    Number.isFinite(value.speedStatPoints) &&
    typeof value.ability === "string" &&
    (value.item === null || typeof value.item === "string") &&
    isStrings(value.conditions);

/**
 * Whether a tool result has everything the ladder reads. A host could hand
 * the view an error result or one from an older server; show a message then
 * instead of throwing. Checks every row, because one malformed row would
 * otherwise throw halfway through a render. Slots must be distinct: they are
 * the rows' identity (the same Pokémon may appear twice) and the tie-break.
 */
export function isSpeedLadderData(value: unknown): value is SpeedLadderData {
    if (!isObject(value)) return false;
    const { order, ties } = value;
    if (!Array.isArray(order) || order.length === 0 || !order.every(isEntry)) return false;
    if (new Set(order.map((entry) => entry.slot)).size !== order.length) return false;
    return (
        // Optional, but rendered when present.
        (value.format === undefined || typeof value.format === "string") &&
        (value.formatName === undefined || typeof value.formatName === "string") &&
        typeof value.trickRoom === "boolean" &&
        Array.isArray(ties) &&
        ties.every(isStrings) &&
        isStrings(value.conditions) &&
        isStrings(value.assumptions)
    );
}
