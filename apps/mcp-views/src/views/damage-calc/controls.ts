/**
 * The calculator's controls as plain data: what the original call set, the
 * arguments for a recalculation, and the words for what the user changed.
 * No Preact here, so the tests can drive it directly.
 */
import type { DamageCalcData } from "./types.js";

export const WEATHERS = ["sun", "rain", "sand", "snow"] as const;
export const TERRAINS = ["electric", "grassy", "misty", "psychic"] as const;
export type Weather = (typeof WEATHERS)[number];
export type Terrain = (typeof TERRAINS)[number];

/** The on/off `field` options, in display order. */
export const TOGGLES = [
    { key: "reflect", label: "Reflect" },
    { key: "lightScreen", label: "Light Screen" },
    { key: "auroraVeil", label: "Aurora Veil" },
    { key: "helpingHand", label: "Helping Hand" },
    { key: "friendGuard", label: "Friend Guard" },
    { key: "criticalHit", label: "Critical hit" },
    { key: "singleTarget", label: "Single target" },
] as const;
export type ToggleKey = (typeof TOGGLES)[number]["key"];

export const MIN_STAGE = -6;
export const MAX_STAGE = 6;

export interface Controls {
    weather: Weather | null;
    terrain: Terrain | null;
    toggles: Record<ToggleKey, boolean>;
    /** Stage of the attacker's attacking stat (Atk or SpA, by move category). */
    attackStage: number;
    /** Stage of the defender's matching defence (Def or SpD). */
    defenceStage: number;
}

export type ToolArguments = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The stats a move's damage reads, or null for a status move. A few moves
 * break the rule (Body Press attacks with Defense, Psyshock hits Defense);
 * the result doesn't say which stats were used, so those get the usual pair.
 */
export function stagedStats(
    category: string,
): { attack: "atk" | "spa"; defence: "def" | "spd" } | null {
    if (category === "Physical") return { attack: "atk", defence: "def" };
    if (category === "Special") return { attack: "spa", defence: "spd" };
    return null;
}

export const STAT_LABELS: Record<string, string> = {
    hp: "HP",
    atk: "Atk",
    def: "Def",
    spa: "SpA",
    spd: "SpD",
    spe: "Spe",
};

/** "+1", "+0", "-2". */
export const signed = (stage: number) => (stage < 0 ? `-${-stage}` : `+${stage}`);

function readStage(set: unknown, stat: string | undefined): number {
    if (!stat || !isObject(set) || !isObject(set.boosts)) return 0;
    const stage = set.boosts[stat];
    return typeof stage === "number" && Number.isInteger(stage)
        ? Math.max(MIN_STAGE, Math.min(MAX_STAGE, stage))
        : 0;
}

/**
 * The controls as the original call set them, or null when the arguments
 * can't be rebuilt into a call (the view then stays read-only).
 */
export function readControls(input: ToolArguments | null | undefined, category: string): Controls | null {
    if (!isObject(input) || !isObject(input.attacker) || !isObject(input.defender)) return null;
    if (typeof input.move !== "string") return null;
    if (input.field !== undefined && !isObject(input.field)) return null;
    const field = input.field ?? {};
    const stats = stagedStats(category);
    const toggles = {} as Record<ToggleKey, boolean>;
    for (const { key } of TOGGLES) toggles[key] = field[key] === true;
    return {
        weather: WEATHERS.find((weather) => weather === field.weather) ?? null,
        terrain: TERRAINS.find((terrain) => terrain === field.terrain) ?? null,
        toggles,
        attackStage: readStage(input.attacker, stats?.attack),
        defenceStage: readStage(input.defender, stats?.defence),
    };
}

export function sameControls(a: Controls, b: Controls): boolean {
    return (
        a.weather === b.weather &&
        a.terrain === b.terrain &&
        a.attackStage === b.attackStage &&
        a.defenceStage === b.defenceStage &&
        TOGGLES.every(({ key }) => a.toggles[key] === b.toggles[key])
    );
}

/** One set's arguments with one stat stage replaced; every other key is kept. */
function withStage(set: unknown, stat: string | undefined, stage: number, original: number) {
    const base = isObject(set) ? set : {};
    // Leave an untouched stage exactly as the original call wrote it.
    if (!stat || stage === original) return base;
    const boosts: Record<string, unknown> = { ...(isObject(base.boosts) ? base.boosts : {}) };
    if (stage === 0) delete boosts[stat];
    else boosts[stat] = stage;
    const { boosts: _boosts, ...rest } = base;
    return Object.keys(boosts).length ? { ...rest, boosts } : rest;
}

/**
 * Arguments for calculate_damage: the whole original call with the controls'
 * `field` values and stat stages written over it. Always built from the
 * original input, never from the previous recalculation. The tool's schemas
 * are strict, so an option that is off is left out rather than sent as
 * "none" or null.
 */
export function buildArguments(input: ToolArguments, controls: Controls, category: string): ToolArguments {
    const original = readControls(input, category);
    const stats = stagedStats(category);
    const field: Record<string, unknown> = { ...(isObject(input.field) ? input.field : {}) };
    const set = (key: string, value: unknown) => {
        if (value) field[key] = value;
        else delete field[key];
    };
    set("weather", controls.weather);
    set("terrain", controls.terrain);
    for (const { key } of TOGGLES) set(key, controls.toggles[key]);

    const { field: _field, ...rest } = input;
    return {
        ...rest,
        attacker: withStage(input.attacker, stats?.attack, controls.attackStage, original?.attackStage ?? 0),
        defender: withStage(
            input.defender,
            stats?.defence,
            controls.defenceStage,
            original?.defenceStage ?? 0,
        ),
        ...(Object.keys(field).length ? { field } : {}),
    };
}

/**
 * Every way the controls now differ from the original call, in words, for
 * the "changed" line on the card and the note to the model.
 */
export function deviations(original: Controls, current: Controls, data: DamageCalcData): string[] {
    const out: string[] = [];
    const option = (name: string, before: string | null, after: string | null) => {
        if (before === after) return;
        if (after === null) out.push(`${name} cleared (was ${before})`);
        else out.push(`${name} set to ${after}${before ? ` (was ${before})` : ""}`);
    };
    option("weather", original.weather, current.weather);
    option("terrain", original.terrain, current.terrain);
    for (const { key, label } of TOGGLES) {
        if (original.toggles[key] !== current.toggles[key]) {
            out.push(`${label} ${current.toggles[key] ? "on" : "off"}`);
        }
    }
    const stats = stagedStats(data.move.category);
    const stage = (pokemon: string, stat: string | undefined, before: number, after: number) => {
        if (!stat || before === after) return;
        out.push(`${pokemon} at ${signed(after)} ${STAT_LABELS[stat]} (was ${signed(before)})`);
    };
    stage(data.attacker.pokemon, stats?.attack, original.attackStage, current.attackStage);
    stage(data.defender.pokemon, stats?.defence, original.defenceStage, current.defenceStage);
    return out;
}

/**
 * A percentage cut to one decimal, the way damage-calc notation writes it
 * (57.97 reads 57.9, as in the result's `description`). The tool rounds to
 * two decimals, so this works on whole hundredths.
 */
export function percent(value: number): string {
    return (Math.floor(Math.round(value * 100) / 10) / 10).toFixed(1);
}

export const possessive = (name: string) => `${name}'s`;

/** "does 57.9–69.5% to Kingambit (guaranteed 2HKO)", or the no-damage wording. */
function outcome(data: DamageCalcData, verb: string): string {
    const { attacker, defender, move, damage, knockOut } = data;
    const subject = `${possessive(attacker.pokemon)} ${move.name}`;
    if (damage.max === 0) {
        const reason = data.noDamageReason ? ` (${data.noDamageReason.replace(/\.$/, "")})` : "";
        return `${subject} ${verb} no damage to ${defender.pokemon}${reason}`;
    }
    const range = `${percent(damage.minPercent)}–${percent(damage.maxPercent)}%`;
    return `${subject} ${verb} ${range} to ${defender.pokemon}${knockOut ? ` (${knockOut.text})` : ""}`;
}

/**
 * One standalone note for the model about what the card shows now. Each note
 * replaces the last one, so it names every current change, and a reset says
 * so instead of leaving the previous change standing.
 */
export function summarize(data: DamageCalcData, changes: string[]): string {
    if (changes.length === 0) {
        return (
            "In the damage calculator the user undid their changes, so it shows the original " +
            `call again: ${outcome(data, "does")}.`
        );
    }
    return (
        `In the damage calculator the user changed the conditions (${changes.join("; ")}): ` +
        `${outcome(data, "now does")}. Everything else is unchanged from the original call.`
    );
}
