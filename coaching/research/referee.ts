import { heuristicPilot } from "#lab/pilot/heuristic-pilot";
import { runPilotGame } from "#lab/pilot/match";
import { mixSeed } from "#lab/pilot/random";
import { owing } from "#lab/pilot/search-eval";
import type { Observation, PilotSpec, SideId, World } from "#lab/pilot/types";
import { SIDES } from "#lab/replays/parse";
import { CHAMPIONS_BO3_FORMAT_ID } from "#lab/showdown";
import { visible } from "../rollout.js";
import { type Drill, fixed } from "../scouting.js";

type Reference = {
    world: World;
    views: Record<SideId, Observation>;
    path: string[];
    index: number;
};

export async function reference(d: Drill, turn: number): Promise<Reference | null> {
    const { seat, seed, style } = d.scenario;
    const views = {} as Record<SideId, Observation>;
    let world: World | undefined;
    const watch = (side: SideId): PilotSpec => {
        const pilot = side === seat ? fixed(d.slots, "balanced") : fixed(d.opponent, style);
        return {
            ...pilot,
            information: side === seat ? "oracle" : "fair",
            create(config) {
                const bot = pilot.create(config);
                return {
                    choose(obs) {
                        const view = { ...obs, world: undefined };
                        if (obs.kind === "move" && obs.turn === turn) {
                            views[side] = view;
                            if (side === seat) world = obs.world;
                        }
                        return bot.choose(view);
                    },
                };
            },
        };
    };
    const config = (s: SideId) => ({ team: s === seat ? d.mine : d.foe, pilot: watch(s) });
    const game = await runPilotGame({
        seed,
        p1: config("p1"),
        p2: config("p2"),
        formatId: CHAMPIONS_BO3_FORMAT_ID,
    });
    if (!world) return null;
    const choices = game.decisions[seat].slice(1);
    const index = choices.findIndex((row) => row.turn === turn && row.kind === "move");
    if (
        index < 0 ||
        SIDES.some((s) => game.decisions[s].some((r) => r.turn <= turn && (r.error || r.fallback)))
    )
        throw Error("Invalid reference game");
    return { world, views, index, path: choices.slice(0, index + 1).map((r) => r.choice) };
}

// Independent policy, fresh rolls after the recorded position. Both pilots see
// just their own request and side log. Choose both moves before stepping either.
export async function finish(
    ref: Reference,
    seat: SideId,
    command: string,
    seed: number,
    persona: "tempo" | "control",
    followUp: "balanced" | "pressure",
) {
    const b = ref.world.fork(seed);
    const offset = b.log.length;
    const make = (s: SideId) =>
        heuristicPilot({ persona: s === seat ? followUp : persona }).create({
            seed: mixSeed(seed, s === "p1" ? 1 : 2) & 65535,
            context: ref.views[s].context,
        });
    const bots = { p1: make("p1"), p2: make("p2") };
    // A pilot started midgame must learn its seat before it can interpret the
    // first switch lines. The wait request consumes no actions or random draws.
    for (const s of SIDES)
        await bots[s].choose({
            ...ref.views[s],
            log: [],
            turn: 0,
            request: { wait: true, side: { id: s } },
        });
    let opening: string | undefined;
    for (let step = 0; step < 120 && !b.ended; step++) {
        const selection: [SideId, string][] = [];
        for (const s of owing(b)) {
            if (!step && s === seat) {
                selection.push([s, command]);
                continue;
            }
            const view = ref.views[s];
            const answer = await bots[s].choose({
                ...view,
                kind: b.requestState,
                turn: b.turn,
                log: [...view.log, ...visible(b.log.slice(offset), s)],
                request: b[s].activeRequest,
            });
            const choice = typeof answer === "string" ? answer : answer.choice;
            if (choice === "default") throw Error("Fallback in continuation");
            if (!step && s !== seat) opening = choice;
            selection.push([s, choice]);
        }
        if (!selection.length) throw Error("Stalled continuation");
        for (const [s, choice] of selection)
            if (!b.choose(s, choice))
                throw Error(`Referee rejected ${choice} on step ${step} (${b[s].choice.error})`);
    }
    if (!b.ended || !opening) throw Error("Incomplete continuation");
    return { score: !b.winner ? 0.5 : b.winner === b[seat].name ? 1 : 0, opening };
}
