import { generator, mixSeed } from "#lab/pilot/random";
import {
    combine,
    greedyChoice,
    rolloutChoice,
    type SlotOption,
    slotOptions,
} from "#lab/pilot/search-candidates";
import { owing } from "#lab/pilot/search-eval";
import type { Observation, SideId, SimBattle } from "#lab/pilot/types";
import { toId } from "#lab/replays/parse";
import type { Action } from "./decision.js";
import { other, type Position, positions, predict, type Read, type Sheets } from "./position.js";
import weights from "./weights.json";

export const { model } = weights;
export const tendencies = (read: Read) => ({
    guard: read.guard ? predict(model.protect.full, read.x) : 0,
    swap: read.bench ? predict(model.switch.full, read.x) : 0,
});

export function sheetsFor(obs: Observation): Sheets {
    const { side, ownTeam, opponentSheet } = obs.context;
    if (!opponentSheet) throw Error("No open sheet");
    const foe = opponentSheet.map(({ species, moves, ability }) => ({ species, moves, ability }));
    return side === "p1" ? { p1: ownTeam, p2: foe } : { p2: ownTeam, p1: foe };
}

// Showdown appends three lines for an HP update. Use the public line unless
// reconstructing one pilot's own side for a policy in the independent audit.
export function visible(log: string[], side?: SideId): string[] {
    const out: string[] = [];
    for (let i = 0; i < log.length; i++) {
        const line = log[i];
        if (!line.startsWith("|split|")) {
            out.push(line);
            continue;
        }
        if (i + 2 >= log.length) throw Error("Incomplete public message");
        const shared = log[i + (line === `|split|${side}` ? 1 : 2)];
        if (shared) out.push(shared);
        i += 2;
    }
    return out;
}

// Allocate class mass once per slot. Without this, adding more legal targets
// or bench choices would artificially increase the frequency of that action.
function mass(options: SlotOption[], read: Read | null) {
    const { guard, swap } = read ? tendencies(read) : { guard: 0, swap: 0 };
    const group = (o: SlotOption) => (o.protect ? "guard" : o.kind === "switch" ? "swap" : "other");
    const target = { guard, swap, other: Math.max(0.02, 1 - guard - swap) };
    const total = { guard: 0, swap: 0, other: 0 };
    const map = new Map<SlotOption, number>();
    for (const o of options) {
        const w = Math.exp(o.prior * 4);
        total[group(o)] += w;
        map.set(o, w);
    }
    for (const [o, w] of map) map.set(o, (w * target[group(o)]) / total[group(o)]);
    return map;
}

export function reply(battle: SimBattle, side: SideId, frame: Position, seed: number) {
    const req = battle[side].activeRequest;
    const lists = [0, 1].map((i) => slotOptions(req, i, battle, side));
    const weights = lists.map((list, i) => mass(list, frame.slots[side][i]));
    const joints = combine(lists);
    const dist = joints.map((j) => j.parts.reduce((p, o, i) => p * (weights[i].get(o) ?? 0), 1));
    const sum = dist.reduce((a, b) => a + b, 0);
    let draw = generator(seed)() * sum;
    for (const [i, w] of dist.entries()) {
        draw -= w;
        if (draw < 0) return joints[i].choice;
    }
    return rolloutChoice(battle, side);
}

export type Trial = { roll: number; hidden: number; replySeed: number; style: "attack" | "mixed" };
// Independent namespaces for candidate screening and confirming one locked change.
// No drill seed, private team order, subsequent choices or winner enter this schedule.
export function trials(board: number, stage: "screen" | "finalists" | "check"): Trial[] {
    const seed = mixSeed(0xcca7, board, stage === "screen" ? 1 : stage === "check" ? 2 : 3);
    return Array.from({ length: stage === "screen" ? 6 : stage === "check" ? 24 : 10 }, (_, i) => ({
        roll: mixSeed(seed, i, 1),
        hidden: mixSeed(seed, i, 2),
        replySeed: mixSeed(seed, i, 3),
        style: i % 2 ? "mixed" : "attack",
    }));
}
export type Context = { obs: Observation; sheets: Sheets; frame: Position; simple?: boolean };
export function context(obs: Observation): Context {
    if (obs.world?.level !== "sampled") throw Error("Requires a sampled decision");
    const sheets = sheetsFor(obs);
    const frame = positions(obs.log, sheets).at(-1);
    if (!frame || frame.turn !== obs.turn) throw Error("Decision frame missing");
    return { obs, sheets, frame };
}

// Does the altered slot visibly act? Exclude false lessons from immune
// targets, a flinch, failed switches and Trick failing against a Mega Stone.
export function executed(lines: string[], side: SideId, action: Action) {
    return action.changes.every((change) => {
        const slot = side + (change.index ? "b" : "a");
        if (change.part.startsWith("switch "))
            return lines.some((l) => l.startsWith(`|switch|${slot}:`));
        if (!change.move) return false;
        const start = lines.findIndex(
            (l) => l.startsWith(`|move|${slot}:`) && toId(l.split("|")[3]) === change.move,
        );
        if (start < 0) return false;
        const events = lines.slice(start + 1);
        const stop = events.findIndex((l) => /^\|(move|upkeep|turn|cant)\|/.test(l));
        const effect = events.slice(0, stop < 0 ? events.length : stop);
        if (change.direct)
            return effect.some(
                (l) => l.startsWith(`|-damage|${other(side)}`) && !l.includes("|[from]"),
            );
        if (["trick", "switcheroo"].includes(change.move))
            return effect.some((l) => l.startsWith(`|-item|${slot}:`));
        return !effect.some((l) => /^\|-(fail|miss|notarget)\|/.test(l));
    });
}

function settle(battle: SimBattle) {
    for (let n = 0; n < 12; n++) {
        if (battle.ended || battle.requestState !== "switch") return true;
        const actions = owing(battle).map((s) => [s, greedyChoice(battle, s)] as const);
        for (const [id, choice] of actions) if (!battle.choose(id, choice)) return false;
    }
    return false;
}

function count(lines: string[], side: SideId) {
    return lines.filter((l) => l.startsWith(`|faint|${side}`)).length;
}
function finish(battle: SimBattle, side: SideId) {
    return !battle.winner ? 0.5 : battle.winner === battle[side].name ? 1 : 0;
}

export function rollout(ctx: Context, choice: string, trial: Trial) {
    const { obs, frame, sheets } = ctx;
    const side = obs.context.side;
    const foe = other(side);
    if (obs.world?.level !== "sampled") throw Error("Requires a sampled decision");
    const b = obs.world.fork(trial.roll, trial.hidden);
    const actors = owing(b);
    if (!actors.includes(side)) return null;
    // Both choices are fixed before either is sent to the simulator.
    const replyFor = (s: SideId) =>
        b.requestState === "switch"
            ? greedyChoice(b, s)
            : trial.style === "mixed" && obs.turn > 1 && !ctx.simple
              ? reply(b, s, frame, trial.replySeed)
              : trial.style === "attack"
                ? rolloutChoice(b, s)
                : greedyChoice(b, s);
    const opponent = actors.includes(foe) ? replyFor(foe) : null;
    if (!b.choose(side, choice) || (opponent && !b.choose(foe, opponent)) || !settle(b))
        return null;
    const first = visible(b.log);
    // From a replacement, also play the next full turn. From a move, look
    // ahead through the partner's next action after any forced switches.
    const horizon = obs.kind === "move" ? 1 : 2;
    for (let n = 0; n < horizon && !b.ended; n++) {
        if (b.requestState !== "move") return null;
        const choices = owing(b).map((s) => [s, rolloutChoice(b, s)] as const);
        for (const [s, cmd] of choices) if (!b.choose(s, cmd)) return null;
        if (!settle(b)) return null;
    }
    const lines = visible(b.log);
    let score: number;
    if (b.ended) score = finish(b, side);
    else {
        const end = positions([...obs.log, ...lines], sheets).at(-1);
        if (!end || end.turn <= obs.turn) return null;
        const p = predict(ctx.simple ? model.value.simple : model.value.full, end.value);
        score = side === "p1" ? p : 1 - p;
    }
    return {
        score,
        style: trial.style,
        first,
        lines,
        lost: count(lines, side),
        taken: count(lines, foe),
        earlyLoss: count(first, side),
        earlyTaken: count(first, foe),
        terminal: Boolean(b.ended),
    };
}
export type Outcome = NonNullable<ReturnType<typeof rollout>>;
