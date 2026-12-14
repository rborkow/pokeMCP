import { mixSeed } from "#lab/pilot/random";
import { greedyChoice, rolloutChoice } from "#lab/pilot/search-candidates";
import { owing } from "#lab/pilot/search-eval";
import type { ShowdownRequest, SideId } from "#lab/pilot/types";
import { HeuristicPlayer } from "#lab/sim/heuristic-player";
import { other } from "./position.js";
import { type Context, type Outcome, reply, type Trial, visible } from "./rollout.js";

// Start a heuristic partway through a game. A wait request sets the pilot's
// seat BEFORE parsing the initial switch lines, without advancing its RNG.
export function continuation(
    side: SideId,
    persona: "balanced" | "pressure",
    seed: number,
    log: string[],
) {
    const player = new HeuristicPlayer(
        {},
        { persona, leadMode: "fixed", mega: 1, seed: [seed & 65535, 1, 2, 3] },
    );
    let answer = "";
    player.choose = (choice: string) => {
        answer = choice;
    };
    const wait = { side: { id: side }, wait: true };
    player.receiveRequest(wait);
    for (const line of log) player.receiveLine(line);
    return (lines: string[], request: ShowdownRequest) => {
        for (const line of lines) player.receiveLine(line);
        answer = "";
        player.receiveRequest(request);
        return answer;
    };
}

export function endgame(ctx: Context, choice: string, trial: Trial): Outcome | null {
    const { obs, frame } = ctx;
    const world = obs.world;
    if (world?.level !== "sampled") throw Error("Requires a sampled decision");
    const me = obs.context.side;
    const foe = other(me);
    const b = world.fork(trial.roll, trial.hidden);
    const hero = continuation(me, "balanced", mixSeed(trial.roll, 1), obs.log);
    // Give the other bot only the percentages it would have seen.
    const publicLog = obs.log.map((line) =>
        line.replace(/(\d+)\/(\d+)(?=[ |]|$)/g, (_, hp, max) =>
            Number(max) === 100
                ? _
                : `${Math.max(1, Math.floor((100 * Number(hp)) / Number(max)))}/100`,
        ),
    );
    const rival = continuation(
        foe,
        trial.style === "mixed" ? "balanced" : "pressure",
        mixSeed(trial.roll, 2),
        publicLog,
    );
    const seen = { p1: 0, p2: 0 };
    const respond = (side: SideId) => {
        const changes = visible(b.log.slice(seen[side]), side);
        seen[side] = b.log.length;
        return (side === me ? hero : rival)(changes, b[side].activeRequest);
    };
    let first: string[] | undefined;
    let lines: string[] | undefined;
    for (let step = 0; step < 80 && !b.ended; step++) {
        const actors = owing(b);
        if (!actors.length || (!step && !actors.includes(me))) return null;
        if (step && b.requestState === "move") {
            if (!first) first = visible(b.log);
            if (!lines && b.turn >= obs.turn + (obs.kind === "move" ? 2 : 3))
                lines = visible(b.log);
        }
        const selections = actors.map((side) => {
            if (!step && side === me) return [side, choice] as const;
            if (!step && b.requestState === "move" && trial.style === "mixed") {
                const cmd =
                    obs.turn > 1 && !ctx.simple
                        ? reply(b, side, frame, trial.replySeed)
                        : greedyChoice(b, side);
                return [side, cmd] as const;
            }
            return [side, respond(side)] as const;
        });
        for (const [s, cmd] of selections)
            if (!cmd || cmd === "default" || !b.choose(s, cmd)) return null;
    }
    if (!b.ended) return null;
    const terminal = !lines;
    first ??= visible(b.log);
    lines ??= visible(b.log);
    const lost = (log: string[], side: SideId) =>
        log.filter((l) => l.startsWith(`|faint|${side}`)).length;
    return {
        first,
        lines,
        terminal,
        style: trial.style,
        score: !b.winner ? 0.5 : b.winner === b[me].name ? 1 : 0,
        lost: lost(lines, me),
        taken: lost(lines, foe),
        earlyLoss: lost(first, me),
        earlyTaken: lost(first, foe),
    };
}

// Give the straightforward attacking line a chance even when it changes both
// targets. Use a separate draw with no connection to the real opponent's spread.
export function direct(ctx: Context) {
    const { obs } = ctx;
    if (obs.kind !== "move" || obs.world?.level !== "sampled") return undefined;
    return rolloutChoice(obs.world.fork(173, 471), obs.context.side);
}
