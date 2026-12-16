// Build a local, read-only example from an actual hosted drill. The HTML has
// only precomputed lessons and public observations, no simulator or answer key.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runPilotGame } from "#lab/pilot/match";
import { renderObservation, slotMoveOptions } from "#lab/pilot/render";
import type { Observation, PilotSpec } from "#lab/pilot/types";
import { SIDES } from "#lab/replays/parse";
import { CHAMPIONS_BO3_FORMAT_ID, Teams } from "#lab/showdown";
import { observe, options } from "./decision.js";
import { replay } from "./drill.js";
import { buildPool } from "./engine.js";
import { lesson, narrative } from "./lesson.js";
import { other } from "./position.js";
import { context } from "./rollout.js";
import { analyze, type Drill, fixed } from "./scouting.js";

// Commit the selected moves and let the original pilot fill in forced
// replacements. Verify each prefix against the same public practice path.
async function trace(d: Drill, prefix: string[]) {
    const { seat, seed, style, holdMega } = d.scenario;
    const base = fixed(d.slots, "balanced");
    const pilot: PilotSpec = {
        ...base,
        create(config) {
            const player = base.create(config);
            let index = 0;
            return {
                async choose(obs) {
                    const answer = await player.choose(obs);
                    if (obs.kind === "preview") return answer;
                    return prefix[index++] ?? answer;
                },
            };
        },
    };
    const hero = { pilot, team: d.mine };
    const rival = { pilot: fixed(d.opponent, style, holdMega), team: d.foe };
    const game = await runPilotGame({
        seed,
        p1: seat === "p1" ? hero : rival,
        p2: seat === "p2" ? hero : rival,
        formatId: CHAMPIONS_BO3_FORMAT_ID,
    });
    const moves = game.decisions[seat].slice(1);
    const at = moves.findIndex((r, i) => i >= prefix.length && r.kind === "move");
    if (
        at < 0 ||
        SIDES.some((s) => game.decisions[s].some((r) => r.error || r.fallback)) ||
        prefix.some((choice, i) => moves[i]?.choice !== choice)
    )
        throw Error("This example needs a reproducible two-turn branch");
    const path = moves.slice(0, at).map((r) => r.choice);
    const state = await replay(d, path);
    if (state.error) throw Error("Example failed to replay");
    return {
        path,
        original: moves[at].choice,
        obs: await observe(d, path),
        events: state.moments.at(-1)?.facts ?? [],
    };
}

function readable(obs: Observation, choice: string) {
    return choice.split(", ").map((part, i) => {
        const raw = part.replace(/ mega\b/, "");
        const actor = obs.request.side.pokemon[i].details.split(",")[0];
        const label = slotMoveOptions(obs, i).find(([a]) => a === raw)?.[1] ?? raw;
        const short = label
            .replace(/ \([^)]+\)/g, "")
            .replace(/: x[\d.]+$/, "")
            .replace(" at their ", " → their ")
            .replace("switch to", "Switch to");
        return `${actor}  ·  ${part.includes(" mega") ? "Mega + " : ""}${short}`;
    });
}

function board(obs: Observation) {
    const side = obs.context.side;
    const { frame } = context(obs);
    const slots = (s: typeof side) =>
        frame.slots[s].flatMap((m) =>
            m ? [{ name: m.species, hp: Math.max(1, Math.round(m.x.hp * 100)) }] : [],
        );
    const full = renderObservation(obs)
        .split("Your options (send the text before the colon):")[0]
        .trim();
    return { mine: slots(side), foe: slots(other(side)), full };
}

type Point = Awaited<ReturnType<typeof trace>>;
type Page = {
    turn: number;
    board: ReturnType<typeof board>;
    choices: {
        play: string[];
        observed: string[];
        facts: string[];
        topic: string;
        totals: { better: number; similar: number; worse: number };
        feedback: string[];
        next?: Page;
    }[];
};
async function page(d: Drill, p: Point): Promise<Page> {
    const { obs, original, path } = p;
    const request = { drill: 0, path: [...path, original] };
    const primary = await lesson(d, request);
    const change = primary.comparison;
    if (!change) throw Error("The example needs two comparable plays");
    const lines = [original, change.action];
    const second =
        obs.turn === 1 &&
        options(obs, original).alternatives.find(
            (a) =>
                a.choice !== change.action &&
                a.changes[0].index === 1 &&
                a.changes[0].part.startsWith("switch "),
        );
    if (second) lines.push(second.choice);
    const choices: Page["choices"] = [];
    for (const [i, choice] of lines.entries()) {
        const next = await trace(d, [...path, choice]);
        const c =
            i < 2 ? change : (await lesson(d, { ...request, alternative: choice })).comparison;
        if (!c) throw Error("A walkthrough comparison is unavailable");
        const from = next.obs.log.lastIndexOf(`|turn|${obs.turn}`);
        if (from < 0 || next.obs.turn !== obs.turn + 1) throw Error("Missing continuation");
        const observed = narrative(next.obs.log.slice(from), obs.context.side);
        const feedback = [
            c.cue,
            c.verdict,
            c.warning,
            c.tradeoffs.upside,
            c.tradeoffs.downside,
            c.question,
        ].filter((line): line is string => Boolean(line));
        choices.push({
            play: readable(obs, choice),
            observed,
            facts: next.events,
            topic: c.topic,
            totals: {
                better: c.evidence.better,
                similar: c.evidence.similar,
                worse: c.evidence.worse,
            },
            feedback,
            next: obs.turn === 1 ? await page(d, next) : undefined,
        });
    }
    return { turn: obs.turn, board: board(obs), choices };
}

async function main() {
    const { entries } = await buildPool();
    const mine = entries.find((e) => e.id === "6b18276a13afd1a674546c27-2");
    const foe = entries.find((e) => e.id === "6b101d30ada8eea1c94d7699-1");
    if (!mine || !foe) throw Error("This walkthrough uses the December 2026 snapshot");
    const { report, drills } = await analyze({
        paste: Teams.export(mine.team),
        sheet: foe.id,
        seed: 42,
    });
    const d = drills[report.firstDrill];
    const example = await page(d, await trace(d, []));
    const data = JSON.stringify(example).replaceAll("<", "\\u003c");
    const template = readFileSync(join(__dirname, "walkthrough.html"), "utf8");
    writeFileSync(
        join(__dirname, ".cache/walkthrough.html"),
        template.replace('"WALKTHROUGH_DATA"', () => data),
    );
    console.log("Wrote coaching/.cache/walkthrough.html");
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
