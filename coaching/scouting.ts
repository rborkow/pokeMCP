import { z } from "zod";
import { heuristicPilot } from "#lab/pilot/heuristic-pilot";
import { runPilotGame } from "#lab/pilot/match";
import { slotMoveOptions } from "#lab/pilot/render";
import { checkChoice } from "#lab/pilot/session";
import type { PilotSpec } from "#lab/pilot/types";
import { CHAMPIONS_BO3_FORMAT_ID, championsDex } from "#lab/showdown";
import { chooseLead } from "../src/connector/plan.js";
import { assumptions, buildPool, hash, parse, plan, provenance, type Team } from "./engine.js";
import weights from "./weights.json";

const paste = z.string().trim().min(1).max(12000);
export const requestSchema = z
    .object({
        paste,
        revision: paste.optional(),
        opponent: paste.optional(),
        sheet: z.string().min(1).max(80).optional(),
        seed: z.number().int().min(1).max(60000).default(42),
    })
    .strict()
    .refine(
        (v) => !(v.sheet && v.opponent),
        "Choose one opponent or leave both blank for a field report.",
    );
export type Submission = z.infer<typeof requestSchema>;
export const model = {
    ...provenance,
    policy: "hosted-v6",
    coaching: { version: weights.version, policy: "material-v2", weights: hash(weights) },
};
export class InvalidTeam extends Error {}
async function readTeam(text: string, label: string) {
    try {
        return await parse(text);
    } catch (e) {
        const message = e instanceof Error ? e.message : "Invalid paste";
        throw new InvalidTeam(`${label}: ${message.slice(0, 400)}`);
    }
}
type Style = "balanced" | "pressure" | "tempo";
type Seat = "p1" | "p2";
type Spread = "supplied" | "fast" | "bulky";
export function fixed(slots: number[], style: Style | "control", holdMega = false): PilotSpec {
    const pilot = heuristicPilot({ persona: style, leadMode: "fixed" });
    return {
        id: holdMega ? `${pilot.id}-no-mega` : pilot.id,
        create(seat) {
            const player = pilot.create(seat);
            return {
                async choose(obs) {
                    if (obs.kind === "preview") {
                        // A fixed lineup bypasses the pilot's normal preview. Set its
                        // side before it receives either lead's entrance on turn one.
                        await player.choose({
                            ...obs,
                            log: [],
                            request: { wait: true, side: { id: seat.context.side } },
                        });
                        return preview(slots);
                    }
                    const answer = await player.choose(obs);
                    if (!holdMega) return answer;
                    return (typeof answer === "string" ? answer : answer.choice).replace(
                        / mega\b/g,
                        "",
                    );
                },
            };
        },
    };
}
function preview(slots: number[]) {
    return `team ${slots.map((i) => i + 1).join("")}`;
}
function names(team: Team, slots: number[]) {
    return slots.map((i) => team[i].species);
}
function bulky(team: Team) {
    return team.map((m) => ({ ...m, evs: { ...m.evs, hp: 32, spe: 2 } }));
}
// Keep opposing openings independent of the player's paste, including on an A/B rerun.
function formations(foe: Team) {
    const slots = foe.map((_, i) => i);
    const support = slots.find((i) =>
        foe[i].moves.some((move) =>
            ["Tailwind", "Trick Room", "Fake Out", "Follow Me", "Rage Powder"].includes(move),
        ),
    );
    const byPower = slots.sort((a, b) => {
        const power = (i: number) => {
            const stats = championsDex.species.get(foe[i].species).baseStats;
            return Math.max(stats.atk, stats.spa);
        };
        return power(b) - power(a);
    });
    const order = [...new Set([support ?? byPower[0], ...byPower])];
    return [order.slice(0, 4), [order[2], order[3], order[4], order[5]]];
}
type Scenario = {
    holdMega?: boolean;
    seed: number;
    style: Style;
    seat: Seat;
    spread: Spread;
    opening: number;
};
function scenarios(seed: number, estimated: boolean) {
    const rows: Scenario[] = [];
    for (const spread of (estimated ? ["fast", "bulky"] : ["supplied"]) as Spread[])
        for (const opening of [0, 1])
            for (const style of ["balanced", "pressure"] as const)
                for (const seat of ["p1", "p2"] as const)
                    rows.push({ spread, opening, style, seat, seed });
    return rows;
}
export type Drill = {
    mine: Team;
    foe: Team;
    slots: number[];
    opponent: number[];
    scenario: Scenario;
};
type Line = { choice: string; description: string; moveSlot?: number; directSlot?: number };
export async function play(
    { mine, foe, slots, opponent, scenario }: Drill,
    opening?: string,
    collect?: Line[],
) {
    const { seed, style, seat } = scenario;
    const hero = { team: mine, pilot: fixed(slots, "balanced") };
    if (opening || collect) {
        const original = hero.pilot;
        hero.pilot = {
            id: original.id,
            create(seat) {
                const bot = original.create(seat);
                let first = true;
                return {
                    async choose(obs) {
                        const answer = await bot.choose(obs);
                        if (!first || obs.kind !== "move") return answer;
                        first = false;
                        if (collect) {
                            const baseline = typeof answer === "string" ? answer : answer.choice;
                            const parts = baseline.split(",").map((x) => x.trim());
                            const available = [slotMoveOptions(obs, 0), slotMoveOptions(obs, 1)];
                            if (parts.length === 2) {
                                for (const i of [0, 1]) {
                                    const actor = mine[slots[i]].species;
                                    const base = parts[i].replace(/ mega\b/, "");
                                    const mega = parts[i] !== base;
                                    for (const [action, label] of available[i]) {
                                        if (
                                            action === base ||
                                            action === "note" ||
                                            // Don't ask a player to predict a form change for an immune target.
                                            / at their .*: x0$/.test(label) ||
                                            action.includes(" -") ||
                                            action === "pass"
                                        )
                                            continue;
                                        const moves = [...parts];
                                        moves[i] =
                                            mega && action.startsWith("move ")
                                                ? `${action} mega`
                                                : action;
                                        const choice = moves.join(", ");
                                        if ("error" in checkChoice(choice, obs)) continue;
                                        const before =
                                            available[i].find(([cmd]) => cmd === base)?.[1] ??
                                            parts[i];
                                        collect.push({
                                            choice,
                                            moveSlot: action.startsWith("move ") ? i : undefined,
                                            directSlot:
                                                label.includes(" at their ") &&
                                                label.includes("): x")
                                                    ? i
                                                    : undefined,
                                            description: `${actor}: ${label} instead of ${before}${mega && action.startsWith("switch") ? " (delay Mega Evolution)" : ""}`,
                                        });
                                    }
                                }
                            }
                        }
                        return opening ?? answer;
                    },
                };
            },
        };
    }
    const rival = { team: foe, pilot: fixed(opponent, style, scenario.holdMega) };
    const game = await runPilotGame({
        p1: seat === "p1" ? hero : rival,
        p2: seat === "p2" ? hero : rival,
        seed,
        formatId: CHAMPIONS_BO3_FORMAT_ID,
    });
    const other = seat === "p1" ? "p2" : "p1";
    if (
        game.previewChoices[seat] !== preview(slots) ||
        game.previewChoices[other] !== preview(opponent)
    )
        throw Error("Preview mismatch");
    const move = game.decisions[seat].find((d) => d.kind === "move");
    const accepted =
        !!move && !move.error && !move.fallback && (!opening || move.choice === opening);
    const lines = game.sideLogs[seat];
    const firstTurn: string[] = [];
    let firstLoss: string | undefined;
    let firstOut: string | undefined;
    let lossTurn: number | undefined;
    const landed = [false, false];
    const executed = [false, false];
    const exchanged = [false, false];
    let actor = -1;
    let enemyLosses = 0;
    let opposingMega: string | undefined;
    let turn = 0;
    for (const line of lines) {
        const [, kind, who, move, target] = line.split("|");
        if (kind === "turn") turn = Number(who);
        if (kind === "-mega" && turn === 1 && who.startsWith(other)) opposingMega = who.slice(5);
        if (turn === 1 && kind === "move") {
            actor = who.startsWith(seat) ? (who[2] === "a" ? 0 : 1) : -1;
            if (actor >= 0) executed[actor] = true;
        }
        if (turn === 1 && actor >= 0) {
            if (["-fail", "-miss", "-immune"].includes(kind) && !landed[actor])
                executed[actor] = false;
            if (kind === "-item" || kind === "-enditem") exchanged[actor] = true;
        }
        if (
            turn === 1 &&
            actor >= 0 &&
            kind === "-damage" &&
            who.startsWith(other) &&
            !line.includes("|[from]")
        )
            landed[actor] = executed[actor] = true;
        if (kind === "move" && turn === 1)
            firstTurn.push(
                `${who.slice(5)} used ${move}${target !== who && target?.includes(": ") ? ` on ${target.slice(5)}` : ""}`,
            );
        if (kind === "faint" && who.startsWith(other)) enemyLosses++;
        if (kind === "faint" && who.startsWith(seat) && !firstLoss) {
            firstOut = who.slice(5);
            lossTurn = turn;
            firstLoss = `${firstOut} fainted on turn ${turn}`;
        }
    }
    return {
        scenario,
        score: game.winner === seat ? 1 : game.winner === "tie" ? 0.5 : 0,
        firstTurn,
        action: move?.choice,
        accepted,
        firstLoss,
        firstOut,
        lossTurn,
        enemyLosses,
        opposingMega,
        landed,
        executed,
        exchanged,
        fallbacks: [...game.decisions.p1, ...game.decisions.p2].filter((d) => d.fallback).length,
    };
}
type Game = Awaited<ReturnType<typeof play>>;
function total(games: Pick<Game, "score">[]) {
    return games.reduce((n, g) => n + g.score, 0);
}
function tally(games: Game[]) {
    return {
        games: games.length,
        wins: games.filter((g) => g.score === 1).length,
        ties: games.filter((g) => g.score === 0.5).length,
        losses: games.filter((g) => !g.score).length,
        points: total(games),
    };
}
export function paired(
    a: Pick<Game, "score" | "scenario" | "fallbacks">[],
    b: Pick<Game, "score" | "scenario" | "fallbacks">[],
) {
    if (
        !a.length ||
        a.length !== b.length ||
        a.some((g, i) => hash(g.scenario) !== hash(b[i].scenario))
    )
        throw Error("Unmatched scenarios");
    const delta = a.map((g, i) => g.score - b[i].score);
    const splits = (["style", "opening", "spread", "seat", "seed"] as const).flatMap((key) =>
        [...new Set(a.map((g) => g.scenario[key]))].map((value) => {
            const values = delta.filter((_, i) => a[i].scenario[key] === value);
            return { key, value, points: values.reduce((x, y) => x + y, 0), games: values.length };
        }),
    );
    const better = delta.filter((d) => d > 0).length;
    const worse = delta.filter((d) => d < 0).length;
    const gain = total(a) - total(b);
    const reversal = splits.some((row) => row.points < 0) && splits.some((row) => row.points > 0);
    const fallback = a.concat(b).some((g) => g.fallbacks);
    const signal = fallback
        ? "fallback"
        : gain === 0
          ? "tied"
          : reversal
            ? "mixed"
            : Math.abs(better - worse) < 3
              ? "thin"
              : gain > 0
                ? "favored"
                : "behind";
    return { signal, gain, better, worse, same: a.length - better - worse, splits };
}
// Vary one slot on the weak opening. Screen on the example and compare the
// chosen action with the original on fresh rolls under the same conditions.
async function rehearse(drill: Drill, seed: number) {
    const alternatives: Line[] = [];
    const baseline = await play(drill, undefined, alternatives);
    let count = 1;
    if (!baseline.accepted || !baseline.action) return { count };
    const candidates = [];
    // Interleave slots so a long list of targets cannot crowd out the partner.
    const groups = drill.slots
        .slice(0, 2)
        .map((i) =>
            alternatives.filter((l) => l.description.startsWith(`${drill.mine[i].species}:`)),
        );
    for (let i = 0; i < 8; i++)
        for (const group of groups) {
            const line = group[i];
            if (!line) continue;
            const game = await play(drill, line.choice);
            count++;
            // Legal targeting alone misses ability immunities, protection and moves that never execute.
            if (line.moveSlot !== undefined && !game.executed[line.moveSlot]) continue;
            if (line.directSlot !== undefined && !game.landed[line.directSlot]) continue;
            if (
                line.moveSlot !== undefined &&
                /: (Trick|Switcheroo) \(/.test(line.description) &&
                !game.exchanged[line.moveSlot]
            )
                continue;
            if (game.accepted && !game.fallbacks) candidates.push({ line, game });
        }
    const best = candidates.sort(
        (a, b) =>
            b.game.score - a.game.score ||
            b.game.enemyLosses - a.game.enemyLosses ||
            (b.game.lossTurn ?? Number.POSITIVE_INFINITY) -
                (a.game.lossTurn ?? Number.POSITIVE_INFINITY),
    )[0];
    if (!best) return { count };
    const control: Game[] = [];
    const test: Game[] = [];
    for (let i = 0; i < 4; i++) {
        const next = { ...drill, scenario: { ...drill.scenario, seed: seed + 3 + i } };
        const a = await play(next, baseline.action);
        const b = await play(next, best.line.choice);
        count += 2;
        if (!a.accepted || !b.accepted || a.fallbacks || b.fallbacks) return { count };
        control.push(a);
        test.push(b);
    }
    return {
        count,
        experiment: {
            original: baseline.action,
            change: best.line.description,
            directSlot: best.line.directSlot,
            choice: best.line.choice,
            originalRecord: tally(control),
            trialRecord: tally(test),
            gain: total(test) - total(control),
            earlyLosses: {
                original: control.filter((g) => g.lossTurn && g.lossTurn <= 2).length,
                trial: test.filter((g) => g.lossTurn && g.lossTurn <= 2).length,
            },
            note: "Same opposing four, style, spread and seat. Four new seeds after screening one-slot changes. A rehearsal, not a prediction.",
        },
    };
}
// An exercise can be useful even when it has no reliable advantage.
export function lineConfidence(
    gain: number | undefined,
    stress?: { better: number; worse: number },
    sensitive = false,
) {
    if (gain === undefined) return "unavailable";
    if (gain <= 0) return "no-gain";
    if (sensitive || gain < 2 || !stress || stress.worse > 0 || stress.better < 3)
        return "uncertain";
    return "supported";
}
type Target = { id: string; date?: string; sourceFormat?: string; team: Team };
async function scout(mine: Team, t: Target, seed: number) {
    const foe = t.team;
    const estimated = t.id !== "explicit";
    const planner = await plan(mine, foe);
    const { lead, back, matrix, alternatives } = planner;
    const brings = alternatives[0].indices;
    const other = chooseLead(brings, matrix).indices;
    const picks = [
        [...lead.indices, ...back.indices],
        [...back.indices, ...lead.indices],
        [...other, ...brings.filter((i) => !other.includes(i))],
    ];
    const formationsToTest = formations(foe);
    function drill(
        slots: number[],
        scenario: Scenario,
        opponent = formationsToTest[scenario.opening],
    ): Drill {
        return {
            mine,
            foe: scenario.spread === "bulky" ? bulky(foe) : foe,
            slots,
            opponent,
            scenario,
        };
    }
    async function trial(slots: number[], seeds: number[]) {
        const games: Game[] = [];
        for (const s of seeds)
            for (const row of scenarios(s, estimated)) games.push(await play(drill(slots, row)));
        return games;
    }
    const screen = [];
    for (const slots of picks) screen.push({ slots, screen: tally(await trial(slots, [seed])) });
    // Choose the challenger before inspecting either confirmation seed.
    const [baseline, ...rest] = screen;
    const challenger = rest.sort((a, b) => b.screen.points - a.screen.points)[0];
    const confirmation = [seed + 1, seed + 2];
    const base = await trial(baseline.slots, confirmation);
    const alt = await trial(challenger.slots, confirmation);
    const evidence = paired(alt, base);
    const change = evidence.signal === "favored";
    const selected = change ? challenger : baseline;
    const games = change ? alt : base;
    const reference = change ? base : alt;
    const openings = formationsToTest
        .map((slots, i) => ({
            opening: i,
            lead: names(foe, slots.slice(0, 2)),
            ...tally(games.filter((g) => g.scenario.opening === i)),
            alternative: tally(reference.filter((g) => g.scenario.opening === i)),
        }))
        .sort((a, b) => a.points - b.points);
    const weakness = openings[0];
    const indices = games
        .map((_, i) => i)
        .filter((i) => games[i].scenario.opening === weakness.opening);
    const index =
        indices.find((i) => games[i].score === 0 && reference[i].score === 1) ??
        indices.find((i) => games[i].score === 0) ??
        indices[0];
    const sample = games[index];
    const early = new Map<string, number>();
    for (const i of indices) {
        const { firstOut, lossTurn } = games[i];
        if (firstOut && lossTurn && lossTurn <= 2)
            early.set(firstOut, (early.get(firstOut) ?? 0) + 1);
    }
    const common = [...early].sort((a, b) => b[1] - a[1])[0];
    const pattern =
        common && common[1] >= indices.length / 2
            ? `${common[0]} was your first loss by turn two in ${common[1]}/${indices.length} games against that lead. Try keeping it available through turn two and check what you give up.`
            : sample.firstLoss
              ? `In one trial, ${sample.firstLoss}.`
              : "Watch the first exchange.";
    const exercise = drill(selected.slots, sample.scenario);
    const { count, experiment } = await rehearse(exercise, seed);
    // A line found on a single losing game can exploit a specific bot or spread.
    // Challenge it on the same opposing opening with a separate seed.
    let checks = 0;
    const stressTest = async () => {
        if (!experiment || experiment.gain <= 0) return;
        const control: Game[] = [];
        const test: Game[] = [];
        for (const scenario of scenarios(seed + 9, estimated)) {
            if (scenario.opening !== weakness.opening) continue;
            const setup = drill(selected.slots, scenario);
            const a = await play(setup, experiment.original);
            const b = await play(setup, experiment.choice);
            checks += 2;
            if (!a.accepted || !b.accepted || a.fallbacks || b.fallbacks) return;
            control.push(a);
            test.push(b);
        }
        return { ...paired(test, control), original: tally(control), trial: tally(test) };
    };
    const stress = await stressTest();
    // The default rival commits to Mega Evolution whenever possible. Compare
    // the same actions on the same four rolls when it keeps its original form.
    async function withoutMega() {
        if (!experiment || experiment.gain <= 0 || !sample.opposingMega) return;
        const control: Game[] = [];
        const test: Game[] = [];
        for (let i = 0; i < 4; i++) {
            const setup = {
                ...exercise,
                scenario: { ...exercise.scenario, holdMega: true, seed: seed + 3 + i },
            };
            const a = await play(setup, experiment.original);
            const b = await play(setup, experiment.choice);
            checks += 2;
            if (
                !a.accepted ||
                !b.accepted ||
                a.fallbacks ||
                b.fallbacks ||
                a.opposingMega ||
                b.opposingMega
            )
                return;
            control.push(a);
            test.push(b);
        }
        return { ...paired(test, control), original: tally(control), trial: tally(test) };
    }
    const noMega = await withoutMega();
    const row = selected.slots
        .slice(0, 2)
        .flatMap((i) => exercise.opponent.slice(0, 2).map((j) => matrix[i][j]))
        .sort((a, b) => (b.takes?.maxPercent ?? 0) - (a.takes?.maxPercent ?? 0))[0];
    const answers = selected.slots
        .map((i) => matrix[i][row.opponent])
        .filter((c) => ["Counter", "Check"].includes(c.verdict))
        .map((c) => c.pokemon);
    const explain = (p: typeof baseline) => ({
        lead: names(mine, p.slots.slice(0, 2)),
        back: names(mine, p.slots.slice(2)),
        choice: preview(p.slots),
        screen: p.screen,
    });
    const chosen = explain(selected);
    const otherPick = explain(change ? baseline : challenger);
    const caution = change
        ? "The alternate gained ground against the two sampled openings. Other leads can reverse the result."
        : evidence.signal === "behind"
          ? "The planner performed better against the two sampled openings. Other leads can reverse the result."
          : "The trials do not clearly separate the two. Keep the planner as a starting point.";
    const benchmark = row.takes
        ? `${row.target}’s ${row.takes.move} into ${row.pokemon} is estimated at ${row.takes.minPercent}–${row.takes.maxPercent}%${row.takes.conditions ? ` (${row.takes.conditions})` : ""}.`
        : "No modeled damaging move for this pair.";
    const swap = chosen.lead.every((n) => otherPick.lead.includes(n))
        ? `For comparison, replay the same leads with ${otherPick.back.join(" + ")} in back.`
        : `Compare with ${otherPick.lead.join(" + ")} up front.`;
    const sensitive = sample.opposingMega && (!noMega || noMega.gain <= 0 || noMega.worse > 0);
    const confidence = lineConfidence(experiment?.gain, stress, Boolean(sensitive));
    const caveat = noMega
        ? ` When ${sample.opposingMega} stayed in its original form, the change scored ${noMega.trial.points}/4 versus ${noMega.original.points}/4.`
        : "";
    const comparison = experiment
        ? `${experiment.change}. This scored ${experiment.trialRecord.points}/4 versus ${experiment.originalRecord.points}/4 on fresh rolls.${caveat}`
        : "";
    const check = stress
        ? ` On one more roll across conditions, it improved ${stress.better} outcomes, worsened ${stress.worse} and tied ${stress.same}.`
        : "";
    const task =
        confidence === "supported"
            ? `Try this line in practice. ${comparison}${check}`
            : confidence === "uncertain"
              ? `The advantage is uncertain. ${comparison}${check} Replay both lines before choosing.`
              : `${experiment ? `The tested change did not improve the score. ${comparison} ` : ""}${swap}`;
    const risk = weakness.points <= weakness.games / 4 ? "Treat this as a difficult matchup. " : "";
    const openingGap = weakness.alternative.points - weakness.points;
    const conditional =
        openingGap > 0
            ? `The alternate plan scored ${weakness.alternative.points}/${weakness.games} against ${weakness.lead.join(" + ")} versus ${weakness.points}/${weakness.games} for the starting plan. Compare them before committing. `
            : "";
    // The rival sees the six, never our chosen four. Freeze both plans before
    // this independent check and keep its results out of the edit comparison.
    const response = await plan(foe, mine);
    const rivalSlots = [...response.lead.indices, ...response.back.indices];
    const rivalLead = names(foe, rivalSlots.slice(0, 2));
    const otherSlots = change ? baseline.slots : challenger.slots;
    const againstRival = (slots: number[], scenario: Scenario) =>
        drill(slots, { ...scenario, opening: 2 }, rivalSlots);
    const primary: Game[] = [];
    const secondary: Game[] = [];
    for (const roll of [seed + 10, seed + 11]) {
        for (const scenario of scenarios(roll, estimated)) {
            if (scenario.opening !== 0) continue;
            primary.push(await play(againstRival(selected.slots, scenario)));
            secondary.push(await play(againstRival(otherSlots, scenario)));
        }
    }
    const comparisonVsRival = paired(secondary, primary);
    const revisit = primary.findIndex((g, i) => g.score < secondary[i].score);
    const scene = primary[Math.max(0, revisit)].scenario;
    const responseRisk = comparisonVsRival.signal === "favored";
    const takeaway = responseRisk
        ? swap
        : comparisonVsRival.signal === "behind"
          ? "The starting plan held up."
          : "There is no clear edge here.";
    const rivalAdvice =
        comparisonVsRival.signal === "fallback"
            ? "A simulator fallback affected the opponent test. Disregard this comparison."
            : `If they plan for your six and lead ${rivalLead.join(" + ")}, the starting plan scored ${total(primary)}/${primary.length} and the alternate scored ${total(secondary)}/${secondary.length}. ${takeaway}`;
    const rival = {
        lead: rivalLead,
        back: names(foe, rivalSlots.slice(2)),
        starting: tally(primary),
        alternative: tally(secondary),
        evidence: comparisonVsRival,
        responseRisk,
        advice: rivalAdvice,
    };
    const prompt = `${risk}Practice ${chosen.lead.join(" + ")} against ${weakness.lead.join(" + ")}. ${conditional}${pattern} ${task}`;
    return {
        exercise,
        alternativeExercise: drill(otherSlots, sample.scenario),
        rivalExercise: againstRival(selected.slots, scene),
        rivalAlternative: againstRival(otherSlots, scene),
        evaluate: () => trial(selected.slots, [seed + 7, seed + 8]),
        summary: {
            id: t.id,
            rival,
            date: t.date,
            sourceFormat: t.sourceFormat,
            opponent: foe.map((m) => m.species),
            advice: [
                `Start with ${chosen.lead.join(" + ")} and keep ${chosen.back.join(" + ")} in back.`,
                caution,
                conditional.trim(),
                responseRisk ? rivalAdvice : "",
            ]
                .filter(Boolean)
                .join(" "),
            recommended: { ...chosen, confirmation: tally(games) },
            alternative: { ...otherPick, confirmation: tally(reference) },
            screening: screen.map(explain),
            evidence: {
                ...evidence,
                comparison: "Challenger minus planner",
                challenger: preview(challenger.slots),
            },
            weakness,
            openings,
            pattern,
            benchmark,
            startingSpeed: {
                mine: row.pokemon,
                speed: row.speed.member,
                opponent: row.target,
                opposingSpeed: row.speed.threat,
                order: row.speed.normal,
            },
            answers,
            example: {
                ...sample,
                alternativeScore: reference[index].score,
                alternativeTurn: reference[index].firstTurn,
            },
            prompt,
            experiment,
            confidence,
            noMega,
            stress,
            gameCount:
                primary.length +
                secondary.length +
                checks +
                count +
                screen.reduce((n, p) => n + p.screen.games, 0) +
                base.length +
                alt.length,
        },
    };
}
async function targets(input: Submission, teams: Team[]): Promise<Target[]> {
    if (input.opponent)
        return [{ id: "explicit", team: await readTeam(input.opponent, "Opponent") }];
    const { entries } = await buildPool();
    if (input.sheet) {
        const entry = entries.find((e) => e.id === input.sheet);
        if (!entry) throw new InvalidTeam("Unknown or excluded tournament sheet");
        return [entry];
    }
    const key = (team: Team) => hash(team.map((m) => m.species).sort());
    const seen = new Set(teams.map(key));
    const events = new Set<string>();
    const picked = [];
    for (const entry of entries) {
        if (seen.has(key(entry.team)) || events.has(entry.event)) continue;
        picked.push(entry);
        events.add(entry.event);
        seen.add(key(entry.team));
        if (picked.length === 4) break;
    }
    if (picked.length < 2)
        throw new InvalidTeam("Not enough distinct events. Supply an opponent paste.");
    return picked;
}
export async function analyze(input: Submission, progress = (_done: number, _count: number) => {}) {
    const teams = [await readTeam(input.paste, "Team")];
    if (input.revision) teams.push(await readTeam(input.revision, "Revision"));
    const field = await targets(input, teams);
    const drills: Drill[] = [];
    type View = Awaited<ReturnType<typeof scout>>["summary"] & {
        drill: number;
        alternativeDrill: number;
        rivalDrill: number;
        rivalAlternativeDrill: number;
    };
    const matchups: { original: View; revision?: View; edit?: Edit }[] = [];
    const changes = [];
    if (teams[1])
        for (const [i, m] of teams[0].entries()) {
            for (const field of ["species", "moves", "ability", "item", "nature", "evs"] as const) {
                const before = m[field] ?? null;
                const after = teams[1][i][field] ?? null;
                if (hash(before) !== hash(after))
                    changes.push({ slot: i + 1, species: m.species, field, before, after });
            }
        }
    let completed = 0;
    const count = field.length;
    progress(completed, count);
    for (const t of field) {
        const results: Awaited<ReturnType<typeof scout>>[] = [];
        for (const team of teams) {
            const result = await scout(team, t, input.seed);
            results.push(result);
        }
        const [original, revision] = results;
        const view = (r: typeof original) => ({
            ...r.summary,
            drill: drills.push(r.exercise) - 1,
            alternativeDrill: drills.push(r.alternativeExercise) - 1,
            rivalDrill: drills.push(r.rivalExercise) - 1,
            rivalAlternativeDrill: drills.push(r.rivalAlternative) - 1,
        });
        let edit: Edit | undefined;
        if (revision) {
            const control = await original.evaluate();
            const test = await revision.evaluate();
            edit = { ...paired(test, control), original: tally(control), revision: tally(test) };
        }
        completed++;
        progress(completed, count);
        matchups.push({
            original: view(original),
            revision: revision ? view(revision) : undefined,
            edit,
        });
    }
    matchups.sort(
        (a, b) =>
            a.original.recommended.confirmation.points - b.original.recommended.confirmation.points,
    );
    const first = matchups[0].original;
    const review = teams[1] ? summarizeEdits(matchups) : undefined;
    return {
        drills,
        report: {
            model,
            seed: input.seed,
            changes,
            review,
            focus: first.prompt,
            firstDrill: first.drill,
            matchups,
            games: matchups.reduce(
                (n, m) =>
                    n +
                    m.original.gameCount +
                    (m.revision?.gameCount ?? 0) +
                    (m.edit?.original.games ?? 0) * 2,
                0,
            ),
            assumptions: [
                input.opponent
                    ? "Using supplied sets."
                    : `${assumptions} Also tested moving 30 Speed points into HP.`,
                "Bot trials only. Scores give half credit for ties. One seed screens three plans. Two fresh seeds compare the planner with the stronger challenger. Both seats, openings and styles are crossed. Repeated scenarios are correlated.",
                "Damage and speed are single-matchup estimates before partner actions, using the original spread. The simulator resolves the full turn. Estimated points, unknown player choices and planner mechanics can change conclusions.",
                "The rival planner chooses four from the open sheets. Its lead is a scenario to practice, not a frequency estimate. Two separate seeds compare the frozen plans against it.",
                "Edit comparisons include replanning and two more unused seeds. A gain means the revision scored higher in the same scenarios.",
            ],
        },
    };
}

type Edit = ReturnType<typeof paired> & {
    original: ReturnType<typeof tally>;
    revision: ReturnType<typeof tally>;
};
type EditRow = {
    original: { id: string; weakness: { lead: string[] } };
    edit?: ReturnType<typeof paired>;
};
function summarizeEdits(rows: EditRow[]) {
    const results = rows.map(({ original, edit }) => ({
        id: original.id,
        opening: original.weakness.lead,
        gain: edit!.gain,
        signal: edit!.signal,
    }));
    const gains = results.filter((r) => r.gain > 0);
    const losses = results.filter((r) => r.gain < 0);
    const totalGain = results.reduce((n, r) => n + r.gain, 0);
    const message = results.some((r) => r.signal === "fallback")
        ? "Simulator fallback occurred. Recheck before adopting this edit."
        : gains.length && losses.length
          ? "Scores moved in both directions. Recheck the biggest drop before keeping the edit."
          : results.some((r) => r.signal === "mixed")
            ? "The effect reverses across conditions. Inspect the splits before changing the team."
            : results.some((r) => r.signal === "favored")
              ? "The revision is worth another trial against different opponents."
              : results.some((r) => r.signal === "behind")
                ? "Keep the original for now and revisit the weakest matchup."
                : "There is no clear reason to switch based on these trials.";
    return { message, totalGain, results: results.sort((a, b) => a.gain - b.gain) };
}
