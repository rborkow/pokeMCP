import { PROTECT_MOVES } from "#lab/pilot/search-candidates";
import { SIDES, type Side, toId } from "#lab/replays/parse";
import { replayStates, STATE_FEATURES, type TurnState } from "#lab/replays/states";
import { championsDex } from "#lab/showdown";

// Shared by the offline fit and the coach. Inputs are just the two open sheets
// and protocol through a |turn| marker. No selections, Stat Points or player IDs.
type OpenSet = { species: string; moves: string[]; ability?: string; item?: string };
export type Sheets = Record<Side, OpenSet[]>;
export const other = (side: Side): Side => (side === "p1" ? "p2" : "p1");
export type Features = Record<string, number>;
export type Weights = { bias?: number } & Record<string, number>;
export function predict(weights: Weights, x: Features) {
    let z = 0;
    for (const [key, weight] of Object.entries(weights)) z += weight * x[key];
    if (!Number.isFinite(z)) throw Error("Incompatible coaching model");
    return 1 / (1 + Math.exp(-z));
}

type Active = {
    species: string;
    name: string;
    hp: number;
    status: string;
    entered: number;
    protected: number;
    damageTurn: number;
    speedStage: number;
    offenseStage: number;
    sheet: OpenSet;
};
export type Read = {
    species: string;
    guard: boolean;
    bench: boolean;
    x: Features;
};
export type Position = {
    turn: number;
    state: TurnState;
    value: Features;
    slots: Record<Side, (Read | null)[]>;
};

const base = (species: string) => championsDex.species.get(species).baseSpecies || species;
const at = (text: string) => text.slice(0, 3);
const usable = (a: Active | undefined): a is Active => Boolean(a && a.hp > 0);
const protects = (m: Active) => m.sheet.moves.some((move) => PROTECT_MOVES.has(toId(move)));
const fakeOut = (m: Active, turn: number) =>
    m.entered === turn - 1 && m.sheet.moves.some((move) => toId(move) === "fakeout");
const stage = (n: number) => Math.max(-6, Math.min(n, 6));

function speed(mon: Active, wind: boolean) {
    const spe = championsDex.species.get(mon.species).baseStats.spe + 20;
    const boost = mon.speedStage;
    return (
        spe *
        (wind ? 2 : 1) *
        (mon.status === "par" ? 0.5 : 1) *
        (boost > 0 ? 1 + boost / 2 : 2 / (2 - boost))
    );
}
// A coarse public pressure feature. This deliberately avoids inferring exact damage.
function power(a: Active, b: Active) {
    const user = championsDex.species.get(a.species);
    const foe = championsDex.species.get(b.species);
    let best = 0;
    for (const name of a.sheet.moves) {
        const move = championsDex.moves.get(name);
        if (!move.basePower || !championsDex.getImmunity(move.type, foe.types)) continue;
        const effective = 2 ** championsDex.getEffectiveness(move.type, foe.types);
        const stab = user.types.includes(move.type) ? 1.5 : 1;
        const physical = move.category === "Physical";
        const ratio =
            (user.baseStats[physical ? "atk" : "spa"] + 20) /
            (foe.baseStats[physical ? "def" : "spd"] + 20);
        best = Math.max(best, (effective * stab * move.basePower * ratio) / 150);
    }
    return Math.min(best, 4);
}

function describe(state: TurnState, field: Map<string, Active>, room: boolean): Position {
    const { turn, sides } = state;
    const pair = (s: Side) => [field.get(`${s}a`), field.get(`${s}b`)];
    const reads = (s: Side) => {
        const f = other(s);
        const foes = pair(f).filter(usable);
        const own = pair(s);
        const bench = sides[s].alive > 2;
        return own.map((mon, i): Read | null => {
            if (!usable(mon)) return null;
            const partner = own[1 - i];
            const faster = (foe: Active) => {
                const gap =
                    speed(mon, sides[s].tailwindTurns > 0) - speed(foe, sides[f].tailwindTurns > 0);
                return gap === 0 ? 0.5 : Number(room ? gap < 0 : gap > 0);
            };
            return {
                species: mon.species,
                guard: protects(mon),
                bench,
                x: {
                    bias: 1,
                    hp: mon.hp,
                    low: Number(mon.hp <= 0.3),
                    full: Number(mon.hp === 1),
                    hurt: Number(mon.damageTurn === turn - 1),
                    entered: Number(mon.entered === turn - 1),
                    guarded: Number(mon.protected === turn - 1),
                    guardAvailable: Number(protects(mon)),
                    hasBench: Number(bench),
                    injured: Number(Boolean(mon.status)),
                    asleep: Number(["slp", "frz"].includes(mon.status)),
                    stage: mon.offenseStage,
                    ally: usable(partner) ? partner.hp : 0,
                    allyGuard: usable(partner) ? Number(protects(partner)) : 0,
                    outnumbered: Number(!usable(partner)),
                    soloFoe: Number(foes.length === 1),
                    numbers: sides[s].alive - sides[f].alive,
                    late: Math.min(turn, 10) / 10,
                    attack: Math.max(0, ...foes.map((foe) => power(mon, foe))),
                    danger: Math.max(0, ...foes.map((foe) => power(foe, mon))),
                    first: foes.reduce((sum, foe) => sum + faster(foe), 0),
                    fasterThreat: Math.max(
                        0,
                        ...foes.map((foe) => (1 - faster(foe)) * power(foe, mon)),
                    ),
                    theirFake: Number(foes.some((foe) => fakeOut(foe, turn))),
                    myFake: Number(fakeOut(mon, turn)),
                    theirWind: Number(sides[f].tailwindTurns > 0),
                    ourWind: Number(sides[s].tailwindTurns > 0),
                    stallWind: Number(sides[f].tailwindTurns === 1),
                    room: Number(room),
                    pivot: Number(
                        mon.sheet.moves.some((m) =>
                            ["uturn", "voltswitch", "partingshot", "flipturn"].includes(toId(m)),
                        ),
                    ),
                    intimidate: Number(toId(mon.sheet.ability || "") === "intimidate"),
                },
            };
        });
    };
    const slots = { p1: reads("p1"), p2: reads("p2") };
    const value: Features = {};
    for (const key of STATE_FEATURES) value[key] = sides.p1[key] - sides.p2[key];
    value.trickRoom = state.trickRoom;
    const total = sides.p1.alive + sides.p2.alive;
    value.endHp = value.hp / Math.max(1, total);
    value.endAlive = value.alive / Math.max(1, total);
    for (const key of [
        "attack",
        "fasterThreat",
        "first",
        "myFake",
        "guardAvailable",
        "low",
        "full",
        "guarded",
    ]) {
        const sum = (s: Side) => slots[s].reduce((a, m) => a + (m?.x[key] ?? 0), 0);
        value[key] = sum("p1") - sum("p2");
    }
    return { turn, state, value, slots };
}

// Showdown puts an HP colour flag after some denominators. Strip only that
// suffix, so 50/100y and 20/100r remain half and one fifth in both readers.
export function positions(lines: readonly string[], sheets: Sheets): Position[] {
    const log = lines.join("\n").replace(/(\d+\/\d+)[gyr](?=[ |]|$)/gm, "$1");
    const { states } = replayStates(log);
    const result: Position[] = [];
    const field = new Map<string, Active>();
    let turn = 0;
    let room = false;
    for (const line of log.split("\n")) {
        const [, kind, who = "", arg = "", value = ""] = line.split("|");
        const key = at(who);
        const side = who.slice(0, 2) as Side;
        const mon = field.get(key);
        if (kind === "turn") {
            turn = Number(who);
            const state = states[result.length];
            if (!state || state.turn !== turn) throw Error("Turn marker mismatch");
            result.push(describe(state, field, room));
        } else if (
            (kind === "-fieldstart" || kind === "-fieldend") &&
            toId(who.replace(/^move: /, "")) === "trickroom"
        ) {
            room = kind === "-fieldstart";
        } else if (kind === "-clearallboost") {
            for (const active of field.values()) active.speedStage = active.offenseStage = 0;
        } else if (!SIDES.includes(side)) continue;
        else if (["switch", "drag", "replace"].includes(kind)) {
            const species = arg.split(",")[0];
            const sheet = sheets[side].find((m) => base(m.species) === base(species));
            if (!sheet) {
                field.delete(key);
                continue;
            }
            field.set(key, {
                species,
                sheet,
                name: who.slice(5),
                entered: turn,
                protected: -1,
                damageTurn: -1,
                speedStage: 0,
                offenseStage: 0,
                hp: 1,
                status: "",
            });
        } else if (mon && kind === "swap") {
            const dest = side + (arg === "0" ? "a" : arg === "1" ? "b" : arg[2]);
            const copy = field.get(dest);
            if (copy) field.set(key, copy);
            else field.delete(key);
            field.set(dest, mon);
        } else if (mon && kind === "detailschange") mon.species = arg.split(",")[0];
        else if (mon && kind === "faint") mon.hp = 0;
        else if (mon && kind === "move" && PROTECT_MOVES.has(toId(arg))) mon.protected = turn;
        else if (mon && kind === "-status") mon.status = arg;
        else if (mon && kind === "-curestatus") mon.status = "";
        else if (mon && kind === "-clearboost") mon.speedStage = mon.offenseStage = 0;
        else if (mon && ["-boost", "-unboost", "-setboost"].includes(kind)) {
            const stats = championsDex.species.get(mon.species).baseStats;
            const stat =
                arg === "spe"
                    ? "speedStage"
                    : arg === (stats.atk >= stats.spa ? "atk" : "spa")
                      ? "offenseStage"
                      : null;
            if (stat && Number.isFinite(+value))
                mon[stat] = stage(
                    kind === "-setboost"
                        ? +value
                        : mon[stat] + (kind === "-boost" ? 1 : -1) * Number(value),
                );
        }
        if (["switch", "drag", "replace", "-damage", "-heal", "-sethp"].includes(kind)) {
            const current = field.get(key);
            if (!current || current.name !== who.slice(5)) continue;
            const [health, status = ""] = (
                ["switch", "drag", "replace"].includes(kind) ? value : arg
            ).split(" ");
            const [now, max] = health.split("/").map(Number);
            current.hp = max ? now / max : now === 0 ? 0 : current.hp;
            current.status = status;
            if (kind === "-damage") current.damageTurn = turn;
        }
    }
    return result;
}
