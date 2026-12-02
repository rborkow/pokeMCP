/**
 * The calculator's controls as plain data: what the original call set, the
 * arguments for a recalculation, and the words for what the user changed.
 * No Preact here, so the tests can drive it directly.
 */
import { type DamageCalcData, type SetEcho, STAT_IDS } from "./types.js";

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
    /** Stage of the stat the move attacks with (see `stagedStats` for whose). */
    attackStage: number;
    /** Stage of the defender's stat the move hits. */
    defenceStage: number;
}

export type ToolArguments = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

type BoostStat = "atk" | "def" | "spa" | "spd";

/** The two stats a move's damage reads, and whose stat the attacking one is. */
export interface StagedStats {
    attack: { side: "attacker" | "defender"; stat: BoostStat };
    /** Always the defender's. */
    defence: BoostStat;
}
/** The move a result or a call names: enough to tell which stats it reads. */
export type MoveRef = { name: string; category: string };

/** Moves that don't read the pair their category suggests. Keys are move ids. */
const UNUSUAL_STATS: Record<string, StagedStats> = {
    // Attacks with the user's own Defense.
    bodypress: { attack: { side: "attacker", stat: "def" }, defence: "def" },
    // Attacks with the target's Attack.
    foulplay: { attack: { side: "defender", stat: "atk" }, defence: "def" },
    // Special moves that hit Defense.
    psyshock: { attack: { side: "attacker", stat: "spa" }, defence: "def" },
    psystrike: { attack: { side: "attacker", stat: "spa" }, defence: "def" },
    secretsword: { attack: { side: "attacker", stat: "spa" }, defence: "def" },
};

/**
 * The stats a move's damage reads, or null for a status move. Moves that
 * choose their stats during the calculation (Photon Geyser, Shell Side Arm)
 * get their category's usual pair: the result doesn't say which was used.
 */
export function stagedStats(move: MoveRef): StagedStats | null {
    const key = move.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const unusual = Object.hasOwn(UNUSUAL_STATS, key) ? UNUSUAL_STATS[key] : undefined;
    if (unusual) return unusual;
    if (move.category === "Physical") {
        return { attack: { side: "attacker", stat: "atk" }, defence: "def" };
    }
    if (move.category === "Special") {
        return { attack: { side: "attacker", stat: "spa" }, defence: "spd" };
    }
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
export function readControls(
    input: ToolArguments | null | undefined,
    move: MoveRef,
): Controls | null {
    if (!isObject(input) || !isObject(input.attacker) || !isObject(input.defender)) return null;
    if (typeof input.move !== "string") return null;
    if (input.field !== undefined && !isObject(input.field)) return null;
    const field = input.field ?? {};
    const stats = stagedStats(move);
    const toggles = {} as Record<ToggleKey, boolean>;
    for (const { key } of TOGGLES) toggles[key] = field[key] === true;
    return {
        weather: WEATHERS.find((weather) => weather === field.weather) ?? null,
        terrain: TERRAINS.find((terrain) => terrain === field.terrain) ?? null,
        toggles,
        attackStage: readStage(stats && input[stats.attack.side], stats?.attack.stat),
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
export function buildArguments(
    input: ToolArguments,
    controls: Controls,
    move: MoveRef,
): ToolArguments {
    const original = readControls(input, move);
    const stats = stagedStats(move);
    const field: Record<string, unknown> = { ...(isObject(input.field) ? input.field : {}) };
    const set = (key: string, value: unknown) => {
        if (value) field[key] = value;
        else delete field[key];
    };
    set("weather", controls.weather);
    set("terrain", controls.terrain);
    for (const { key } of TOGGLES) set(key, controls.toggles[key]);

    // Both stages can land on the defender (Foul Play), so they are applied in turn.
    const sets = { attacker: input.attacker, defender: input.defender };
    if (stats) {
        const { side, stat } = stats.attack;
        sets[side] = withStage(sets[side], stat, controls.attackStage, original?.attackStage ?? 0);
        sets.defender = withStage(
            sets.defender,
            stats.defence,
            controls.defenceStage,
            original?.defenceStage ?? 0,
        );
    }

    const { field: _field, ...rest } = input;
    return { ...rest, ...sets, ...(Object.keys(field).length ? { field } : {}) };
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
    const stats = stagedStats(data.move);
    const stage = (pokemon: string, stat: string, before: number, after: number) => {
        if (before === after) return;
        out.push(`${pokemon} at ${signed(after)} ${STAT_LABELS[stat]} (was ${signed(before)})`);
    };
    if (stats) {
        const { side, stat } = stats.attack;
        stage(data[side].pokemon, stat, original.attackStage, current.attackStage);
        stage(data.defender.pokemon, stats.defence, original.defenceStage, current.defenceStage);
    }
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
    // The tool's own text gives the model two-decimal percentages; use the
    // same figures so the note and that text never disagree.
    const range = `${damage.minPercent}–${damage.maxPercent}%`;
    return `${subject} ${verb} ${range} to ${defender.pokemon}${knockOut ? ` (${knockOut.text})` : ""}`;
}

/** "Adamant, 2 HP / 32 Atk / 32 Spe". */
export function describeSpread(set: SetEcho): string {
    const spent = STAT_IDS.filter((stat) => set.statPoints[stat] > 0);
    const points = spent.map((stat) => `${set.statPoints[stat]} ${STAT_LABELS[stat]}`).join(" / ");
    return `${set.nature}, ${points || "no stat points"}`;
}

/**
 * Where a recalculation resolved a set differently from the original result.
 * A recalculation replays the original call, so whatever the call left out is
 * filled in from usage again, and that can come out differently (new monthly
 * statistics, say). The card and the model are told when it does.
 */
export function setDifferences(original: DamageCalcData, current: DamageCalcData): string[] {
    const out: string[] = [];
    for (const side of ["attacker", "defender"] as const) {
        const before = original[side];
        const after = current[side];
        const parts: string[] = [];
        if (after.pokemon !== before.pokemon) parts.push(`${after.pokemon} instead of ${before.pokemon}`);
        if (describeSpread(after) !== describeSpread(before)) {
            parts.push(`${describeSpread(after)} instead of ${describeSpread(before)}`);
        }
        if (after.ability !== before.ability) {
            parts.push(`${after.ability || "no ability"} instead of ${before.ability || "no ability"}`);
        }
        if (after.item !== before.item) {
            parts.push(`${after.item ?? "no item"} instead of ${before.item ?? "no item"}`);
        }
        if (parts.length) {
            out.push(
                `${possessive(before.pokemon)} set was filled in differently this time: ${parts.join("; ")}`,
            );
        }
    }
    return out;
}

/**
 * One standalone note for the model about what the card shows now. Each note
 * replaces the last one, so it names every current change, and a reset says
 * so instead of leaving the previous change standing. It claims the rest is
 * unchanged only when `setNotes` (from `setDifferences`) is empty.
 */
export function summarize(data: DamageCalcData, changes: string[], setNotes: string[] = []): string {
    if (changes.length === 0) {
        return (
            "In the damage calculator the user undid their changes, so it shows the original " +
            `call again: ${outcome(data, "does")}.`
        );
    }
    return (
        `In the damage calculator the user changed the conditions (${changes.join("; ")}): ` +
        `${outcome(data, "now does")}. ` +
        (setNotes.length
            ? `${setNotes.join(". ")}. Nothing else differs from the original call.`
            : "Everything else is unchanged from the original call.")
    );
}
