import { heuristicPilot } from "#lab/pilot/heuristic-pilot";
import { SessionStore } from "#lab/pilot/session";
import { hash, type Input, provenance, resolve } from "./engine.js";

type History = { input: Input; bestOf: 1 | 3; choices: string[]; busy: boolean };
export class Practice {
    private store = new SessionStore();
    private histories = new Map<string, History>();
    private history(id: string) {
        const h = this.histories.get(id);
        if (!h || !this.store.ids().includes(id)) throw Error("Practice expired or unknown");
        if (h.busy) throw Error("Decision in progress");
        return h;
    }
    async open(input: Input, bestOf: 1 | 3 = 1) {
        const { mine, foe } = await resolve(input);
        const { session, page } = await this.store.open({
            myTeam: mine,
            opponentTeam: foe,
            opponentPilot: heuristicPilot(),
            seed: input.seed,
            bestOf,
            reproducible: true,
        });
        for (const id of this.histories.keys())
            if (!this.store.ids().includes(id)) this.histories.delete(id);
        this.histories.set(session.id, { input, bestOf, choices: [], busy: false });
        return { id: session.id, decision: 0, page };
    }
    observe(id: string) {
        const h = this.history(id);
        return { id, decision: h.choices.length, page: this.store.get(id).observe() };
    }
    async choose(id: string, decision: number, choice: string) {
        const h = this.history(id);
        if (h.choices.length !== decision) throw Error("Stale decision. Observe again.");
        const session = this.store.get(id);
        if (session.status !== "running") throw Error("Practice ended");
        h.busy = true;
        try {
            const page = await session.choose(choice);
            if (!page.startsWith("NOT SENT:")) h.choices.push(choice);
            return { id, decision: h.choices.length, page };
        } finally {
            h.busy = false;
        }
    }
    async retry(id: string, decision: number) {
        const h = this.history(id);
        if (decision >= h.choices.length || decision < 0) throw Error("Select a past decision");
        return {
            ...(await this.replay(h.input, h.bestOf, h.choices.slice(0, decision))),
            counterfactual: true,
        };
    }
    checkpoint(id: string) {
        const h = this.history(id);
        if (this.store.get(id).status !== "running") throw Error("Practice ended");
        return {
            fingerprint: hash([provenance, h.input]),
            bestOf: h.bestOf,
            choices: [...h.choices],
            pageHash: hash(this.observe(id).page),
        };
    }
    async resume(input: Input, checkpoint: ReturnType<Practice["checkpoint"]>) {
        if (hash([provenance, input]) !== checkpoint.fingerprint)
            throw Error("Different matchup or snapshot");
        return this.replay(input, checkpoint.bestOf, checkpoint.choices, checkpoint.pageHash);
    }
    private async replay(input: Input, bestOf: 1 | 3, choices: string[], pageHash?: string) {
        const copy = await this.open(input, bestOf);
        try {
            for (const [i, choice] of choices.entries()) {
                const result = await this.choose(copy.id, i, choice);
                if (result.decision !== i + 1) throw Error("Replay diverged");
            }
            const current = this.observe(copy.id);
            if (pageHash && pageHash !== hash(current.page)) throw Error("Replay diverged");
            return current;
        } catch (error) {
            this.close(copy.id);
            throw error;
        }
    }
    review(id: string) {
        this.history(id);
        const session = this.store.get(id);
        if (session.status !== "finished") throw Error("Finish practice before review");
        let offset = 0;
        return session.record().games.map((g) => {
            // Restrict feedback to the player's own visible log. A faint signals a
            // position to revisit, not proof that a different move would win.
            let turn = 0;
            const faint = g.log.find((line) => {
                if (line.startsWith("|turn|")) turn = Number(line.split("|")[2]);
                return line.startsWith("|faint|p1");
            });
            const index = g.decisions.findIndex((d) => d.kind === "move" && d.turn === turn);
            const point = offset + Math.max(0, index);
            offset += g.decisions.length;
            return {
                game: g.game,
                winner: g.winner,
                firstFaint: faint,
                decision: point,
                choice: g.decisions[Math.max(0, index)]?.choice,
                suggestion:
                    index >= 0
                        ? "Retry the first faint turn. Compare a defensive line with the original choice."
                        : "Retry team preview with a different lead.",
            };
        });
    }
    close(id: string) {
        const h = this.history(id);
        const record = this.store.close(id);
        this.histories.delete(id);
        return {
            score: record.score,
            choices: h.choices,
            games: record.games.map((g) => ({
                game: g.game,
                winner: g.winner,
                turns: g.turns,
                decisions: g.decisions,
                log: g.log,
            })),
        };
    }
    shutdown() {
        for (const id of this.store.ids()) this.store.close(id);
        this.histories.clear();
    }
}
