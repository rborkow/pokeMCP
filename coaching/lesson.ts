import { textSeed } from "#lab/pilot/random";
import type { Observation, SideId } from "#lab/pilot/types";
import { toId } from "#lab/replays/parse";
import { type Action, DecisionError, observe, options } from "./decision.js";
import { replay } from "./drill.js";
import { direct, endgame } from "./endgame.js";
import { other } from "./position.js";
import { context, executed, type Outcome, rollout, tendencies, trials } from "./rollout.js";
import type { Drill } from "./scouting.js";
import { mean, round } from "./statistics.js";
import { teachingPoint } from "./teaching.js";
import artifact from "./weights.json";

type Pair = { a: Outcome; b: Outcome; difference: number; executed: boolean };
export function compare(results: Pair[]) {
    const count = results.length;
    const better = results.filter((r) => r.difference > 0.02).length;
    const worse = results.filter((r) => r.difference < -0.02).length;
    const acted = results.filter((r) => r.executed).length;
    const delta = mean(results.map((r) => r.difference));
    const byReply = (style: Outcome["style"]) =>
        mean(results.filter((r) => r.a.style === style).map((r) => r.difference));
    const attack = byReply("attack");
    const mixed = byReply("mixed");
    const tally = (arm: "a" | "b") => {
        const values = results.map((r) => r[arm]);
        return {
            firstLoss: values.filter((v) => v.earlyLoss).length,
            firstKO: values.filter((v) => v.earlyTaken).length,
            lost: values.reduce((s, v) => s + v.lost, 0),
            taken: values.reduce((s, v) => s + v.taken, 0),
            ended: values.filter((v) => v.terminal).length,
        };
    };
    const original = tally("a");
    const change = tally("b");
    // These are deterministic rehearsal thresholds, not significance tests.
    const signal =
        acted < 0.625 * count
            ? "unreliable"
            : delta >= 0.125 &&
                better - worse >= 4 &&
                Math.min(attack, mixed) >= 0 &&
                change.taken - change.lost >= original.taken - original.lost - 2
              ? "rehearse"
              : delta <= -0.125 && worse - better >= 4 && Math.max(attack, mixed) <= 0
                ? "keep"
                : "mixed";
    return {
        count,
        better,
        worse,
        similar: count - better - worse,
        acted,
        signal,
        scoreDelta: round(delta),
        attackDelta: round(attack),
        mixedDelta: round(mixed),
        original,
        change,
    };
}

export function narrative(lines: string[], side: SideId) {
    const actions: string[] = [];
    const name = (id: string) => `${id.startsWith(side) ? "your" : "their"} ${id.slice(5)}`;
    for (const line of lines) {
        const [, kind, who = "", what = "", target = ""] = line.split("|");
        if (kind === "move") {
            const aimed =
                /^p[12][ab]: /.test(target) && who !== target && !line.includes("|[spread]")
                    ? ` into ${name(target)}`
                    : "";
            actions.push(`${name(who)} uses ${what}${aimed}`);
        }
        if (kind === "switch" || kind === "drag") actions.push(`${name(who)} enters`);
        if (kind === "faint") actions.push(`${name(who)} faints`);
        if (kind === "cant") actions.push(`${name(who)} cannot move`);
        if (kind === "-miss") actions.push(`${name(who)} misses`);
        if (kind === "-fail") actions.push(`${name(who)} fails`);
        if (kind === "-immune") actions.push(`${name(who)} is immune`);
    }
    return actions;
}
function example(result: Pair, side: SideId) {
    const { a, b } = result;
    return {
        reply: b.style,
        original: narrative(a.first, side),
        change: narrative(b.first, side),
        followUp: narrative(b.lines.slice(b.first.length), side),
        delta: round(result.difference),
    };
}

// Name the concrete two-turn tradeoff. Count by side and public identity so a
// switch into the same slot never gets credit for saving its replacement.
function tradeoffs(results: Pair[], side: SideId) {
    const counts = new Map<
        string,
        { mine: boolean; name: string; original: number; change: number }
    >();
    for (const row of results)
        for (const arm of ["a", "b"] as const) {
            const seen = new Set<string>();
            for (const line of row[arm].lines) {
                if (!line.startsWith("|faint|")) continue;
                const who = line.split("|")[2];
                const name = who.slice(5);
                const key = who.slice(0, 2) + name;
                if (seen.has(key)) continue;
                seen.add(key);
                const cell = counts.get(key) ?? {
                    mine: who.startsWith(side),
                    name,
                    original: 0,
                    change: 0,
                };
                cell[arm === "a" ? "original" : "change"]++;
                counts.set(key, cell);
            }
        }
    const ranked = Array.from(counts.values(), (r) => ({
        ...r,
        gain: (r.change - r.original) * (r.mine ? -1 : 1),
    })).sort((a, b) => b.gain - a.gain);
    const describe = (r: (typeof ranked)[number]) =>
        `${r.mine ? "Your" : "Their"} ${r.name} fainted over the next two turns in ${r.original}/${results.length} simulations with the original play and ${r.change}/${results.length} with the change.`;
    const best = ranked.at(0);
    const worst = ranked.at(-1);
    return {
        upside: best && best.gain > 0 ? describe(best) : undefined,
        downside: worst && worst.gain < 0 ? describe(worst) : undefined,
    };
}

function guidance(action: Action, results: Pair[], obs: Observation, choice: string) {
    const evidence = compare(results);
    const { better, worse, count, change, original, signal } = evidence;
    const order = [...results].sort((a, b) => a.difference - b.difference);
    const live = order.filter((r) => r.executed);
    const typical = live[Math.floor(live.length / 2)] ?? order[Math.floor(order.length / 2)];
    const focus = teachingPoint(obs, action, choice);
    const warning =
        change.firstLoss > original.firstLoss
            ? `You lost at least one Pokémon immediately in ${change.firstLoss} of ${count} trials with the change, up from ${original.firstLoss}. Decide whether you can afford that loss.`
            : undefined;
    const verdict = {
        rehearse:
            "Rehearse this change. It improved the combined score without losing ground against either reply style.",
        keep: "The original outscored this particular alternative in rehearsal. A different reply could reverse the comparison.",
        unreliable: `The simulator confirmed the changed action in only ${evidence.acted} of ${count} trials. Check targeting, turn order and disruption before relying on it.`,
        mixed: "The comparison is inconclusive. Try both plays and look for the reply that changes your preference.",
    }[signal];
    const explanation = `Across ${count} paired endgames the change improved ${better} results, worsened ${worse} and tied ${count - better - worse}.`;
    return {
        action: action.choice,
        description: action.description,
        verdict,
        ...focus,
        warning,
        explanation,
        evidence,
        tradeoffs: tradeoffs(results, obs.context.side),
        example: example(typical, obs.context.side),
        risk: order[0].difference < -0.02 ? example(order[0], obs.context.side) : undefined,
    };
}

export function study(
    obs: Observation,
    choice: string,
    custom?: string,
    policy: "material" | "forecast" = "material",
) {
    const ctx = { ...context(obs), simple: policy === "material" };
    const { original, alternatives } = options(obs, choice, custom);
    const board = textSeed(JSON.stringify(ctx.frame));
    const screen = trials(board, "screen");
    const checks = trials(board, "check");
    const side = obs.context.side;
    const guardrails =
        [...ctx.sheets.p1, ...ctx.sheets.p2].some((m) => toId(m.ability || "") === "illusion") ||
        obs.log.some((l) => /^\|(swap|replace|-transform)\|/.test(l));
    const assumptions =
        "Hypothetical practice only. Opposing reserves and stat points are sampled. The coach tests the change to the end against two bot policies. Opponent tendencies come from older replays. Results describe these simulations only.";
    const reads =
        obs.kind === "move" && obs.turn >= 2 && !guardrails
            ? ctx.frame.slots[other(side)].flatMap((mon) => {
                  if (!mon) return [];
                  const { guard, swap } = tendencies(mon);
                  return [
                      {
                          species: mon.species,
                          guard: mon.guard ? round(guard) : undefined,
                          switch: mon.bench ? round(swap) : undefined,
                      },
                  ];
              })
            : [];
    const base = {
        original,
        turn: obs.turn,
        kind: obs.kind,
        model: artifact.version,
        policy,
        reads,
        assumptions,
    };
    const abstain = (reason: string) => ({ ...base, reason, comparison: undefined });
    if (guardrails)
        return abstain(
            "The replay model does not cover disguised, transformed or swapped identities here. Review the observed log instead.",
        );
    const attack = custom ? undefined : direct(ctx);
    if (attack && attack !== original && !alternatives.some((a) => a.choice === attack)) {
        try {
            const line = options(obs, choice, attack).alternatives[0];
            if (!line.changes.some((c) => / at their .*: x0$/.test(c.after)))
                alternatives.push(line);
        } catch (e) {
            if (!(e instanceof DecisionError)) throw e;
        }
    }
    if (!alternatives.length)
        return abstain("No other supported one-slot choice here. Rewind to the preceding move.");
    const screenOriginal = custom ? [] : screen.map((t) => rollout(ctx, original, t));
    const candidates = alternatives.flatMap((action) => {
        if (custom) return [{ action, score: 0 }];
        const paired = screen.map((t, i) => {
            const a = screenOriginal[i];
            const b = rollout(ctx, action.choice, t);
            if (!a || !b) return null;
            return { gain: b.score - a.score, landed: executed(b.first, side, action) };
        });
        const valid = paired.filter((v) => v !== null);
        if (valid.length !== screen.length || valid.filter((r) => r.landed).length < 3) return [];
        return [{ action, score: mean(valid.map((r) => r.gain)) }];
    });
    candidates.sort((a, b) => b.score - a.score);
    // The best two short lines and an immediate attack compete in new worlds.
    // Confirm only one locked change, using separate rolls and hidden draws.
    const finalists = candidates.filter((c, i) => i < 2 || c.action.choice === attack);
    if (finalists.length > 1) {
        const games = trials(board, "finalists");
        for (const entry of finalists) {
            const scores = games.map((t) => endgame(ctx, entry.action.choice, t)?.score);
            entry.score = scores.includes(undefined)
                ? Number.NEGATIVE_INFINITY
                : mean(scores as number[]) + 0.2 * entry.score;
        }
    }
    const best = finalists
        .filter((c) => Number.isFinite(c.score))
        .sort((a, b) => b.score - a.score)[0];
    if (!best)
        return abstain(
            "No change took effect reliably enough to test. Revisit an earlier decision.",
        );
    const paired: Pair[] = [];
    for (const t of checks) {
        const a = endgame(ctx, original, t);
        const b = endgame(ctx, best.action.choice, t);
        if (!a || !b) {
            if (custom)
                throw new DecisionError(
                    "Could not play both choices legally in the sampled positions",
                );
            return abstain("A paired simulation was rejected. No recommendation.");
        }
        paired.push({
            a,
            b,
            difference: b.score - a.score,
            executed: executed(b.first, side, best.action),
        });
    }
    return {
        ...base,
        reason: undefined,
        screened: custom ? 0 : alternatives.length,
        comparison: guidance(best.action, paired, obs, original),
    };
}

export type LessonRequest = {
    drill: number;
    path: string[];
    decision?: number;
    alternative?: string;
    debrief?: boolean;
};
export async function lesson(drill: Drill, input: LessonRequest) {
    const { path, decision, alternative } = input;
    if (
        !path.length ||
        (decision !== undefined &&
            (!Number.isInteger(decision) || decision < 0 || decision >= path.length))
    )
        throw new DecisionError("Choose a recorded decision");
    const record = await replay(drill, path);
    if (record.error || !record.history) throw new DecisionError("Invalid practice path");
    if (input.debrief && (alternative !== undefined || decision !== undefined))
        throw new DecisionError("Choose a game review or a specific decision");
    const index = decision ?? record.history.findLastIndex((d) => d.kind === "move");
    if (index < 0) throw new DecisionError("Play a turn first");
    const evaluate = async (at: number) => {
        const point = await observe(drill, path.slice(0, at));
        const recorded = record.history[at];
        if (recorded.turn !== point.turn || recorded.kind !== point.kind)
            throw new DecisionError("Practice path did not reproduce");
        return { ...study(point, path[at], alternative), decision: at };
    };
    // Choose review moments from recorded events. The search at each one sees
    // only its own prefix. Never present the first loss as the cause of defeat.
    const moments = record.moments;
    const highlighted = [
        moments[0],
        moments.find((m) => m.losses.length),
        moments.find((m) => m.interruptions.length || m.field.length),
        moments.at(-1),
        ...moments.filter((m) => m.losses.length || m.knockouts.length),
        ...moments,
    ];
    const indices = input.debrief
        ? [...new Set(highlighted.filter(Boolean).map((m) => m.decision))]
              .slice(0, 4)
              .sort((a, b) => a - b)
        : [index];
    const reviews: Awaited<ReturnType<typeof evaluate>>[] = [];
    for (const at of indices) reviews.push(await evaluate(at));
    const result =
        reviews.find((r) => r.comparison?.evidence.signal === "rehearse") ??
        reviews.find((r) => r.comparison?.evidence.signal === "keep") ??
        reviews.find((r) => r.comparison) ??
        reviews[0];
    const recap = input.debrief
        ? reviews.map((r) => ({
              decision: r.decision,
              turn: r.turn,
              topic: r.comparison?.topic,
              signal: r.comparison?.evidence.signal ?? "abstain",
              observed: moments.find((m) => m.decision === r.decision)?.facts ?? [],
          }))
        : undefined;
    const prefix = path.slice(0, result.decision);
    // A retry always ends at the changed decision. The old suffix belongs to
    // a different board. Verify the new prefix against the actual exercise.
    const retry = result.comparison ? [...prefix, result.comparison.action] : undefined;
    if (retry && (await replay(drill, retry)).error)
        throw new DecisionError("Alternative unavailable in this exercise");
    return { ...result, recap, retry };
}
