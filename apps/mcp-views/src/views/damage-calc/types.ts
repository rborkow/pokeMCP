/** `structuredContent` of the calculate_damage tool (see its outputSchema). */
export const STAT_IDS = ["hp", "atk", "def", "spa", "spd", "spe"] as const;
export type StatId = (typeof STAT_IDS)[number];
export type StatTable = Record<StatId, number>;

export interface SetEcho {
    pokemon: string;
    nature: string;
    statPoints: StatTable;
    ability: string;
    item: string | null;
    /** Level 50 stats before stat stages. */
    stats: StatTable;
    boosts?: Record<string, number>;
    status?: string;
}

export interface DamageCalcData {
    format?: string;
    formatName?: string;
    attacker: SetEcho;
    defender: SetEcho;
    move: { name: string; type: string; category: string; basePower: number };
    damage: {
        min: number;
        max: number;
        minPercent: number;
        maxPercent: number;
        defenderHp: number;
    };
    /** Absent when the move deals no damage. */
    knockOut?: { hits: number | null; chancePercent: number | null; text: string };
    noDamageReason?: string;
    description: string;
    conditions: string[];
    assumptions: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;
const isOptional = (value: unknown, type: "string") => value === undefined || typeof value === type;
const isStrings = (value: unknown) =>
    Array.isArray(value) && value.every((entry) => typeof entry === "string");
const isStatTable = (value: unknown) =>
    isObject(value) && STAT_IDS.every((stat) => isCount(value[stat]));
const isSet = (value: unknown) =>
    isObject(value) &&
    typeof value.pokemon === "string" &&
    typeof value.nature === "string" &&
    typeof value.ability === "string" &&
    (value.item === null || typeof value.item === "string") &&
    isStatTable(value.statPoints) &&
    isStatTable(value.stats) &&
    (value.boosts === undefined ||
        (isObject(value.boosts) && Object.values(value.boosts).every(Number.isFinite))) &&
    isOptional(value.status, "string");
const isNullableNumber = (value: unknown) => value === null || Number.isFinite(value);

/**
 * Whether a tool result has everything the card reads. A host could hand the
 * view an error result or a result from an older server, and a recalculation
 * goes through the same check; show a message then instead of throwing
 * halfway through a render. Checks the nested shapes for that reason.
 */
export function isDamageCalcData(value: unknown): value is DamageCalcData {
    if (!isObject(value)) return false;
    const { move, damage, knockOut } = value;
    return (
        isSet(value.attacker) &&
        isSet(value.defender) &&
        isObject(move) &&
        typeof move.name === "string" &&
        typeof move.type === "string" &&
        typeof move.category === "string" &&
        isCount(move.basePower) &&
        isObject(damage) &&
        isCount(damage.min) &&
        isCount(damage.max) &&
        isCount(damage.minPercent) &&
        isCount(damage.maxPercent) &&
        damage.min <= damage.max &&
        isCount(damage.defenderHp) &&
        damage.defenderHp > 0 &&
        (knockOut === undefined ||
            (isObject(knockOut) &&
                typeof knockOut.text === "string" &&
                isNullableNumber(knockOut.hits) &&
                isNullableNumber(knockOut.chancePercent))) &&
        isOptional(value.noDamageReason, "string") &&
        isOptional(value.format, "string") &&
        isOptional(value.formatName, "string") &&
        typeof value.description === "string" &&
        isStrings(value.conditions) &&
        isStrings(value.assumptions)
    );
}
