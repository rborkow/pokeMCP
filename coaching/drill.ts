import { SessionStore } from "#lab/pilot/session";
import { type Drill, fixed } from "./scouting.js";

type RecordedDecision = { turn: number; kind: string; choice: string };
export function timeline(log: string[], history: RecordedDecision[], seat: "p1" | "p2") {
    const turns = history.flatMap((action, decision) =>
        action.kind === "move"
            ? [
                  {
                      turn: action.turn,
                      decision,
                      losses: [] as string[],
                      knockouts: [] as string[],
                      interruptions: [] as string[],
                      field: [] as string[],
                  },
              ]
            : [],
    );
    let current: (typeof turns)[number] | undefined;
    let ownMove: string | undefined;
    for (const line of log) {
        const [, kind, id = "", what = ""] = line.split("|");
        if (kind === "turn") {
            current = turns.find((t) => t.turn === Number(id));
            ownMove = undefined;
            continue;
        }
        if (!current) continue;
        const mine = id.startsWith(seat);
        if (kind === "faint") (mine ? current.losses : current.knockouts).push(id.slice(5));
        if (kind === "move") ownMove = mine ? what : undefined;
        if (kind === "cant") {
            if (mine) current.interruptions.push(`${id.slice(5)} could not move (${what}).`);
            ownMove = undefined;
        }
        if (kind === "-miss" && mine && ownMove) current.interruptions.push(`${ownMove} missed.`);
        if (kind === "-fail" && mine && ownMove) current.interruptions.push(`${ownMove} failed.`);
        if (kind === "-immune" && !mine && ownMove)
            current.interruptions.push(`${id.slice(5)} was immune to ${ownMove}.`);
        if (
            kind === "-activate" &&
            !mine &&
            ownMove &&
            /^move: (Protect|Detect|Spiky Shield|Baneful Bunker|Burning Bulwark)$/.test(what)
        )
            current.interruptions.push(`${id.slice(5)} blocked ${ownMove} with ${what.slice(6)}.`);
        if (kind === "-sidestart" && what === "move: Tailwind")
            current.field.push(`${mine ? "Your" : "Their"} Tailwind started.`);
        if ((kind === "-fieldstart" || kind === "-fieldend") && id === "move: Trick Room")
            current.field.push(`Trick Room ${kind === "-fieldstart" ? "started" : "ended"}.`);
    }
    return turns.map((t) => {
        const facts = [...new Set([...t.interruptions, ...t.field])];
        if (t.losses.length) facts.push(`You lost ${t.losses.join(" and ")}.`);
        if (t.knockouts.length) facts.push(`They lost ${t.knockouts.join(" and ")}.`);
        return { ...t, facts };
    });
}

// A path is the complete sequence after preview. Shorten it to rewind, or
// submit a different suffix to branch. No live sessions survive a request.
export async function replay(drill: Drill, path: string[]) {
    const store = new SessionStore(1);
    const { scenario, mine, foe, slots, opponent } = drill;
    const { session } = await store.open({
        myTeam: mine,
        opponentTeam: foe,
        opponentPilot: fixed(opponent, scenario.style, scenario.holdMega),
        seat: scenario.seat,
        seed: scenario.seed,
        bestOf: 1,
        reproducible: true,
    });
    try {
        let page = await session.choose(`team ${slots.map((i) => i + 1).join("")}`);
        if (page.startsWith("NOT SENT:")) throw Error("Invalid preview");
        for (const [decision, choice] of path.entries()) {
            if (session.status !== "running") return { error: "Practice already ended", decision };
            page = await session.choose(choice);
            if (
                page.startsWith("NOT SENT:") ||
                page.startsWith("NOTE: the simulator rejected") ||
                page.includes("turned out to be unavailable at")
            )
                return { error: page.split("\n")[0], decision };
        }
        if (session.status !== "running" && session.status !== "finished")
            throw Error("Practice failed");
        const finished = session.status === "finished";
        const game = session.record().games[0];
        const history = game.decisions
            .filter((d) => d.kind !== "preview")
            .map((d) => ({ turn: d.turn, kind: d.kind, choice: d.choice }));
        const moments = timeline(game.log, history, scenario.seat);
        let turn = 0;
        const faint = game.log.find((line) => {
            if (line.startsWith("|turn|")) turn = Number(line.split("|")[2]);
            return line.startsWith(`|faint|${scenario.seat}`);
        });
        const retry = history.findIndex((d) => d.turn === turn);
        const review =
            faint && retry >= 0
                ? {
                      retry,
                      turn,
                      message: `${faint.split("|")[2].slice(5)} was your first loss on turn ${turn}. Try coach ${retry} to test alternatives to ${history[retry].choice}. A faint alone does not mean the play was wrong.`,
                  }
                : undefined;
        return {
            page: page.replace(/Call match_close with session .*/, "").trim(),
            decision: path.length,
            finished,
            winner: finished ? game.winner : undefined,
            review,
            history,
            moments,
        };
    } finally {
        store.close(session.id);
    }
}
