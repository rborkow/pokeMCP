import { SessionStore } from "#lab/pilot/session";
import { type Drill, fixed } from "./scouting.js";

// A path is the complete sequence after preview. Shorten it to rewind, or
// submit a different suffix to branch. No live sessions survive a request.
export async function replay(drill: Drill, path: string[]) {
    const store = new SessionStore(1);
    const { scenario, mine, foe, slots, opponent } = drill;
    const { session } = await store.open({
        myTeam: mine,
        opponentTeam: foe,
        opponentPilot: fixed(opponent, scenario.style),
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
            .map((d) => ({ turn: d.turn, choice: d.choice }));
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
                      message: `${faint.split("|")[2].slice(5)} was your first loss on turn ${turn}. Rewind to decision ${retry} and compare protecting or switching with ${history[retry].choice}. Check what that costs your partner.`,
                  }
                : undefined;
        return {
            page: page.replace(/Call match_close with session .*/, "").trim(),
            decision: path.length,
            finished,
            winner: finished ? game.winner : undefined,
            review,
            history,
        };
    } finally {
        store.close(session.id);
    }
}
