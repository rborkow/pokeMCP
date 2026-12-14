import { PROTECT_MOVES } from "#lab/pilot/search-candidates";
import type { Observation } from "#lab/pilot/types";
import { toId } from "#lab/replays/parse";
import type { Action } from "./decision.js";

// Pick a drill from the moves and visible slots, independent of who won or
// what the opponent actually picked. Phrase tactics as checks, not promises.
export function teachingPoint(obs: Observation, action: Action, original: string) {
    const c = action.changes[0];
    const { index, actor } = c;
    const partner = obs.request.side.pokemon[1 - index];
    const ally =
        partner && !partner.condition.endsWith(" fnt") && !partner.commanding
            ? String(partner.details).split(",")[0]
            : undefined;
    const before = original.split(", ")[index];
    const moves = obs.request.active?.[index]?.moves ?? [];
    const old = before.startsWith("move ")
        ? moves[Number(before.split(" ")[1]) - 1]?.id
        : undefined;
    const move = c.move ?? "";
    const changed = action.choice.split(", ");
    const target = (command: string) => command.match(/^move \d+ ([12])(?: mega)?$/)?.[1];
    const joint = (parts: string[]) =>
        Boolean(target(parts[0]) && target(parts[0]) === target(parts[1]));
    const into = c.after.match(/(?:switch to|send in) ([^(]+)/)?.[1]?.trim();
    const drill = (topic: string, cue: string, question: string) => ({ topic, cue, question });
    if (obs.kind === "switch")
        return drill(
            "Choosing a replacement",
            "Compare what each replacement threatens on arrival and what you keep for the last turn.",
            `Which opposing move threatens ${into ?? "the replacement"} before it can act?${ally ? ` Can ${ally} cover it?` : ""}`,
        );
    if (into || before.startsWith("switch "))
        return drill(
            "Switching safely",
            `Count the turn you spend switching ${actor} against the value of bringing it back later.`,
            `Which hits can ${into ?? "the switch-in"} take this turn, and what could ${actor} do on a later entry?`,
        );
    if (PROTECT_MOVES.has(move) || PROTECT_MOVES.has(old ?? "")) {
        const slot = obs.context.side + (index ? "b" : "a");
        const last = obs.log.slice(obs.log.lastIndexOf(`|turn|${obs.turn - 1}`) + 1);
        const repeated =
            obs.turn > 1 &&
            last.some(
                (l) => l.startsWith(`|move|${slot}:`) && PROTECT_MOVES.has(toId(l.split("|")[3])),
            ) &&
            !last.some((l) => l.startsWith(`|switch|${slot}:`) || l.startsWith(`|drag|${slot}:`));
        return drill(
            "When to protect",
            repeated
                ? `${actor} already tried to shield last turn. Check whether the plan depends on a second shield succeeding.`
                : `Compare the damage ${actor} might avoid with the move it gives up by shielding.`,
            ally
                ? `What does ${ally} gain from that turn? What if both opponents target ${ally} instead?`
                : `Which field effect or damage timer changes if ${actor} waits one turn?`,
        );
    }
    const pivots = ["uturn", "flipturn", "voltswitch", "partingshot"];
    if (pivots.includes(move) || pivots.includes(old)) {
        const reserve = obs.request.side.pokemon
            .slice(2)
            .some((p: { condition: string }) => !p.condition.endsWith(" fnt"));
        return reserve
            ? drill(
                  "Switching after a move",
                  `If ${actor} moves first and pivots out, its replacement may have to take the return hit.`,
                  `Who can afford to take that hit, and what can ${actor} do on a later entry?`,
              )
            : drill(
                  "Playing without a reserve",
                  `${actor} has no healthy reserve to switch into. Judge the move by its immediate effect.`,
                  "Which target matters most before the next attack?",
              );
    }
    const speed = ["icywind", "electroweb", "tailwind", "trickroom", "thunderwave", "bulldoze"];
    if (speed.includes(move) || speed.includes(old))
        return drill(
            "Turn order",
            "Write down who moves first on this turn and the next. Check speed changes, priority and Trick Room separately.",
            `Does ${ally ?? actor} get an extra action before the next hit, or is immediate damage more useful?`,
        );
    if (joint(changed) !== joint(original.split(", ")))
        return drill(
            "Concentrating damage",
            "Two moves into one slot can remove a threat before it acts. One well-timed shield can also waste both moves.",
            `If that slot protects or switches, what can the other opposing slot do to ${actor}${ally ? ` and ${ally}` : ""}?`,
        );
    if (c.after.includes("hits both foes") || c.before.includes("hits both foes"))
        return drill(
            "Spread or single target",
            "Check which opposing Pokémon needs to leave the field now. Compare that with damaging both slots.",
            `Can ${actor} remove a threat before it acts, and who can finish the other target next turn?`,
        );
    if (move === "fakeout" || old === "fakeout")
        return drill(
            "Disruption",
            "Check the entry turn, priority blockers and immunities before counting on a flinch.",
            `Which opposing action are you trying to deny, and what can ${ally ?? actor} accomplish in that time?`,
        );
    return drill(
        "Preserving the next turn",
        "Compare the two positions after the opponent replies. Count the actions you still have available.",
        ally
            ? `Which threat should ${actor} address so ${ally} can act again?`
            : `Can ${actor} still act if the opponent moves first? Compare the cleanup turn.`,
    );
}
