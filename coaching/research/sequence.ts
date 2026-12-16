// Measure the policy that a player could follow over *several* turns.
// Each intervention changes the subsequent board. Never splice a decision from
// the recorded game into a different branch or condition analysis on survival.
import { runPilotGame } from "#lab/pilot/match";
import { mixSeed } from "#lab/pilot/random";
import { sampledSearchPilot } from "#lab/pilot/search-pilot";
import type { PilotSpec, SideId } from "#lab/pilot/types";
import { SIDES } from "#lab/replays/parse";
import { CHAMPIONS_BO3_FORMAT_ID } from "#lab/showdown";
import { prior } from "../decision.js";
import { direct } from "../endgame.js";
import { hash } from "../engine.js";
import { study } from "../lesson.js";
import { context } from "../rollout.js";
import { fixed, model } from "../scouting.js";
import { group, interval, mean, round } from "../statistics.js";
import { lineups } from "./lineups.js";

const arms = ["original", "attack", "coach", "once"] as const;
type Arm = (typeof arms)[number];
type Lineup = Awaited<ReturnType<typeof lineups>>["result"][number];
type Row = {
    matchup: number;
    seat: SideId;
    persona: "tempo" | "control" | "search";
    score: Record<Arm, number>;
    decisions: number;
    changes: number;
};

// A separate stress test replaces both heuristic rivals with a pilot that
// searches a payoff matrix at each turn. It sees a sampled world and the same
// fixed preview, never the true opposing reserves or the pending command.
function matrixRival(slots: number[]): PilotSpec {
    const base = sampledSearchPilot({
        prior,
        worlds: 2,
        k: 1,
        myCap: 8,
        foeCap: 4,
        risk: 0.5,
        horizon: 1,
        preview: "matchup",
        evalSet: "fit",
    });
    return {
        ...base,
        create(info) {
            const pilot = base.create({ ...info, seed: mixSeed(0xc704, info.seed) & 65535 });
            return {
                choose(obs) {
                    if (obs.kind === "preview") return `team ${slots.map((i) => i + 1).join("")}`;
                    return pilot.choose(obs);
                },
            };
        },
    };
}

async function playSeries(
    teams: Lineup,
    matchup: number,
    seat: SideId,
    persona: Row["persona"],
    seed: number,
): Promise<Row> {
    const { mine, foe, slots, opponent } = teams;
    const score = {} as Row["score"];
    let decisions = 0;
    let changes = 0;
    let first: { turn: number; board: string; command: string } | undefined;
    let shared: string | undefined;
    for (const arm of arms) {
        const base = fixed(slots, "balanced");
        let applied = false;
        const pilot: PilotSpec = {
            id: arm,
            information: "sampled",
            prior,
            create(seatInfo) {
                const bot = base.create(seatInfo);
                return {
                    async choose(obs) {
                        const answer = await bot.choose({ ...obs, world: undefined });
                        const original = typeof answer === "string" ? answer : answer.choice;
                        if (
                            obs.kind !== "move" ||
                            obs.turn < 2 ||
                            obs.turn > 5 ||
                            arm === "original"
                        )
                            return original;
                        if (arm === "attack") {
                            const command = direct(context(obs));
                            if (!command || command === "default") throw Error("Missing attack");
                            return command;
                        }
                        // Exclude only Showdown's wall-clock markers. All choices,
                        // requests and in-game events must be identical.
                        const board = () =>
                            hash([
                                obs.log.filter((l) => !l.startsWith("|t:|")),
                                obs.request,
                                original,
                            ]);
                        if (arm === "once") {
                            if (first?.turn !== obs.turn) return original;
                            if (board() !== first.board)
                                throw Error("First change reached a different board");
                            applied = true;
                            return first.command;
                        }
                        decisions++;
                        const result = study(obs, original).comparison;
                        if (result?.evidence.signal !== "rehearse") return original;
                        first ??= {
                            turn: obs.turn,
                            board: board(),
                            command: result.action,
                        };
                        changes++;
                        return result.action;
                    },
                };
            },
        };
        const hero = { team: mine, pilot };
        const rival = {
            team: foe,
            pilot: persona === "search" ? matrixRival(opponent) : fixed(opponent, persona),
        };
        const game = await runPilotGame({
            seed,
            formatId: CHAMPIONS_BO3_FORMAT_ID,
            p1: seat === "p1" ? hero : rival,
            p2: seat === "p2" ? hero : rival,
        });
        if (
            SIDES.some((s) =>
                game.decisions[s].some((d) => d.error || d.fallback || d.choice === "default"),
            )
        )
            throw Error(`Invalid game in ${arm}`);
        const prefix = hash(
            SIDES.map((s) => game.decisions[s].filter((d) => d.turn < 2).map((d) => d.choice)),
        );
        if (shared && shared !== prefix) throw Error("Unmatched starting play");
        shared = prefix;
        score[arm] = game.winner === "tie" ? 0.5 : Number(game.winner === seat);
        if (
            arm === "once" &&
            (Boolean(first) !== applied || (changes <= 1 && score.once !== score.coach))
        )
            throw Error("One-change arm diverged");
    }
    return { matchup, seat, persona, score, decisions, changes };
}

function summary(rows: Row[]) {
    const compare = (against: Arm) => {
        const delta = (r: Row) => r.score.coach - r.score[against];
        return {
            mean: round(mean(rows.map(delta))),
            ci95: interval(group(rows, (r) => String(r.matchup), delta)),
            better: rows.filter((r) => delta(r) > 0).length,
            worse: rows.filter((r) => delta(r) < 0).length,
        };
    };
    return {
        gamesPerArm: rows.length,
        decisions: rows.reduce((sum, r) => sum + r.decisions, 0),
        changes: rows.reduce((sum, r) => sum + r.changes, 0),
        changedGames: rows.filter((r) => r.changes > 0).length,
        multiple: rows.filter((r) => r.changes > 1).length,
        scores: Object.fromEntries(arms.map((a) => [a, round(mean(rows.map((r) => r.score[a])))])),
        vsOriginal: compare("original"),
        vsAttack: compare("attack"),
        vsOnce: compare("once"),
    };
}
async function main() {
    const { result, meta } = await lineups(process.argv[2], process.argv[3], true);
    const rows: Row[] = [];
    const smoke = process.argv.includes("--smoke");
    const search = process.argv.includes("--search");
    const repeats = smoke || search ? 1 : 3;
    const rivals: Row["persona"][] = search ? ["search"] : ["tempo", "control"];
    for (const [i, t] of result.slice(0, smoke ? 1 : undefined).entries()) {
        const reversed = { mine: t.foe, foe: t.mine, slots: t.opponent, opponent: t.slots };
        for (const [direction, pair] of [t, reversed].entries())
            for (const [a, seat] of SIDES.entries())
                for (const [b, persona] of rivals.entries())
                    for (let n = 0; n < repeats; n++) {
                        const seed =
                            1 + (mixSeed(search ? 0x5e02 : 0x5e01, i, direction, a, b, n) % 50000);
                        rows.push(await playSeries(pair, i, seat, persona, seed));
                    }
        console.error(`${i + 1}/${result.length} matchups, ${rows.length} paired games`);
    }
    console.log(
        JSON.stringify(
            {
                model,
                meta,
                smoke,
                searchPilot: search ? matrixRival([]).id : undefined,
                repeats,
                all: summary(rows),
                byOpponent: Object.fromEntries(
                    rivals.map((p) => [p, summary(rows.filter((r) => r.persona === p))]),
                ),
            },
            null,
            2,
        ),
    );
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
