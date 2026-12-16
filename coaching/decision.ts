import { runPilotGame } from "#lab/pilot/match";
import { slotMoveOptions, slotSwitchOptions } from "#lab/pilot/render";
import { checkChoice } from "#lab/pilot/session";
import type { Observation, PilotSpec, SpreadPrior } from "#lab/pilot/types";
import { toId } from "#lab/replays/parse";
import { CHAMPIONS_BO3_FORMAT_ID, championsDex } from "#lab/showdown";
import { type Drill, fixed } from "./scouting.js";

// Equal-weight legal templates. The exercise's actual opposing spreads and
// unrevealed four are deliberately unavailable to the search.
export const prior: SpreadPrior = {
    id: "fast-bulky-mixed-v1",
    spreads({ species }) {
        const { atk, spa } = championsDex.species.get(species).baseStats;
        return [
            [2, 32, 32],
            [32, 32, 2],
            [24, 22, 20],
        ].map(([hp, power, spe]) => ({
            nature: "",
            weight: 1,
            points: {
                hp,
                atk: atk > spa ? power : 0,
                def: 0,
                spa: atk > spa ? 0 : power,
                spd: 0,
                spe,
            },
        }));
    },
};
export class DecisionError extends Error {}

// Replay the earlier commands in the same open-sheet format as SessionStore.
// Stop *at* the requested decision. Neither the player's choice there nor a
// later frame or winner can affect the world the coach receives.
export async function observe(drill: Drill, prefix: string[]): Promise<Observation> {
    const { mine, foe, scenario, slots, opponent } = drill;
    const captured = new Error("Reached decision");
    let point: Observation | undefined;
    let i = 0;
    const pilot: PilotSpec = {
        id: "review",
        information: "sampled",
        prior,
        create: () => ({
            choose(obs) {
                if (obs.rejected) throw new DecisionError("Earlier choice rejected");
                if (obs.kind === "preview") return `team ${slots.map((j) => j + 1).join("")}`;
                if (i === prefix.length) {
                    point = obs;
                    throw captured;
                }
                const checked = checkChoice(prefix[i++], obs);
                if ("error" in checked) throw new DecisionError("Invalid practice path");
                return checked.choice;
            },
        }),
    };
    const hero = { team: mine, pilot };
    const rival = { team: foe, pilot: fixed(opponent, scenario.style, scenario.holdMega) };
    try {
        await runPilotGame({
            p1: scenario.seat === "p1" ? hero : rival,
            p2: scenario.seat === "p2" ? hero : rival,
            seed: scenario.seed,
            formatId: CHAMPIONS_BO3_FORMAT_ID,
        });
    } catch (error) {
        if (error !== captured || !point) throw error;
        return point;
    }
    throw new DecisionError("The game ended before this decision");
}

function canonical(obs: Observation, choice: string) {
    const checked = checkChoice(choice, obs);
    if ("error" in checked || checked.choice === "default")
        throw new DecisionError("Choose a specific legal move or switch for each active slot");
    return checked.choice.split(", ").map((s, i) => {
        if (!s.startsWith("move ")) return s;
        const mega = s.includes(" mega");
        const move = s.slice(5).replace(/ mega\b/, "");
        const match = move.match(/ ([-+]?\d+)$/);
        const name = match ? move.slice(0, match.index) : move;
        const moves = obs.request.active[i].moves;
        const n = /^\d+$/.test(name)
            ? +name
            : moves.findIndex((m: { id: string }) => m.id === toId(name)) + 1;
        return `move ${n}${match ? ` ${+match[1]}` : ""}${mega ? " mega" : ""}`;
    });
}
export type Action = {
    choice: string;
    description: string;
    changes: {
        index: number;
        actor: string;
        part: string;
        before: string;
        after: string;
        move?: string;
        direct: boolean;
    }[];
};
export function options(obs: Observation, choice: string, custom?: string) {
    const selected = canonical(obs, choice);
    const commands = selected.map(
        (_, i) =>
            new Map(obs.kind === "move" ? slotMoveOptions(obs, i) : slotSwitchOptions(obs, i)),
    );
    const actor = (i: number) => String(obs.request.side.pokemon[i].details).split(",")[0];
    const label = (part: string, i: number) => {
        const plain = part.replace(/ mega\b/, "");
        const name = commands[i].get(plain) ?? plain;
        return part === plain ? name : `Mega Evolve and use ${name}`;
    };
    const original = selected.join(", ");
    const make = (parts: string[]): Action => {
        const changes = parts.flatMap((part, index) => {
            if (part === selected[index]) return [];
            const move = part.startsWith("move ")
                ? obs.request.active[index].moves[Number(part.split(" ")[1]) - 1]?.id
                : undefined;
            const after = label(part, index);
            return [
                {
                    index,
                    actor: actor(index),
                    part,
                    move,
                    before: label(selected[index], index),
                    after,
                    direct: Boolean(
                        move &&
                            championsDex.moves.get(move).category !== "Status" &&
                            after.includes(" at their "),
                    ),
                },
            ];
        });
        return {
            choice: parts.join(", "),
            changes,
            description: changes
                .map((c) => `${c.actor} — ${c.after} instead of ${c.before}`)
                .join(". "),
        };
    };
    if (custom) {
        const action = make(canonical(obs, custom));
        if (!action.changes.length) throw new DecisionError("That is already the recorded play");
        return { original, alternatives: [action] };
    }
    const alternatives: Action[] = [];
    for (const [i, list] of commands.entries()) {
        const mega = selected[i].endsWith(" mega");
        for (const [cmd, label] of list) {
            if (
                cmd === "note" ||
                cmd === "pass" ||
                (cmd.includes(" -") && !label.includes(" on your ")) ||
                / at their .*: x0$/.test(label)
            )
                continue;
            const option = cmd.startsWith("move ") && mega ? `${cmd} mega` : cmd;
            const parts = selected.with(i, option);
            if (option === selected[i] || "error" in checkChoice(parts.join(", "), obs)) continue;
            alternatives.push(make(parts));
        }
    }
    return { original, alternatives };
}
