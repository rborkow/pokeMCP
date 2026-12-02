/**
 * The Speed ladder's logic, free of Preact so it can be tested without a DOM:
 * the move order, ties, the sentences the view and the model read, and the
 * store that holds the Trick Room switch and the Tailwind recalculations.
 */
import type { Recalculate, TellModel } from "../../shared/serverTool.js";
import type { SpeedEntry, SpeedLadderData } from "./types.js";

/**
 * The order the server would return: entries in request order, then a stable
 * sort by Speed, descending, or ascending under Trick Room
 * (compareSpeed in src/connector/matchup.ts). Tied entries therefore keep
 * request order in both directions, so this never reverses a received order.
 */
export function moveOrder(entries: SpeedEntry[], trickRoom: boolean): SpeedEntry[] {
    return [...entries]
        .sort((a, b) => a.slot - b.slot)
        .sort((a, b) => (trickRoom ? a.speed - b.speed : b.speed - a.speed));
}

/** For each slot in a tie, the other entries with the same Speed, in the given order. */
export function tiedWith(order: SpeedEntry[]): Map<number, SpeedEntry[]> {
    const bySpeed = new Map<number, SpeedEntry[]>();
    for (const entry of order) bySpeed.set(entry.speed, [...(bySpeed.get(entry.speed) ?? []), entry]);
    const ties = new Map<number, SpeedEntry[]>();
    for (const group of bySpeed.values()) {
        if (group.length < 2) continue;
        for (const entry of group) {
            ties.set(
                entry.slot,
                group.filter((other) => other.slot !== entry.slot),
            );
        }
    }
    return ties;
}

/**
 * A name for each slot. The tool allows the same Pokémon twice with two
 * sets, so a repeated name gets its position in the request.
 */
export function slotLabels(order: SpeedEntry[]): Map<number, string> {
    const count = new Map<string, number>();
    for (const entry of order) count.set(entry.pokemon, (count.get(entry.pokemon) ?? 0) + 1);
    return new Map(
        order.map((entry) => [
            entry.slot,
            (count.get(entry.pokemon) ?? 0) > 1
                ? `${entry.pokemon} (entry ${entry.slot + 1})`
                : entry.pokemon,
        ]),
    );
}

export function ordinal(n: number): string {
    const tens = n % 100;
    const suffix =
        tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
    return `${n}${suffix}`;
}

/** "A", "A and B", "A, B and C". */
export function listed(names: string[]): string {
    if (names.length <= 1) return names.join("");
    return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The order in one plain sentence, for the view's title. */
export function headline(order: SpeedEntry[], trickRoom: boolean): string {
    const labels = slotLabels(order);
    const name = (entry: SpeedEntry) => labels.get(entry.slot) ?? entry.pokemon;
    const first = order[0];
    const last = order[order.length - 1];
    if (order.length === 1) return `${name(first)} has ${first.speed} Speed`;
    const prefix = trickRoom ? "Under Trick Room, " : "";
    if (first.speed === last.speed) {
        const all = order.length === 2 ? listed(order.map(name)) : `All ${order.length}`;
        return `${prefix}${all} are tied at ${first.speed} Speed and move in random order`;
    }
    const end = (edge: SpeedEntry, word: "first" | "last") => {
        const group = order.filter((entry) => entry.speed === edge.speed);
        return group.length > 1
            ? `${listed(group.map(name))} tie to move ${word}`
            : `${name(edge)} moves ${word}`;
    };
    return `${prefix}${end(first, "first")}; ${end(last, "last")}`;
}

/** The whole ladder in one sentence that stands on its own, for the model. */
export function describeLadder(order: SpeedEntry[], trickRoom: boolean): string {
    const labels = slotLabels(order);
    const name = (entry: SpeedEntry) => labels.get(entry.slot) ?? entry.pokemon;
    const rows = order.map(
        (entry) =>
            `${name(entry)} ${entry.speed}${entry.conditions.length ? ` (${entry.conditions.join(", ")})` : ""}`,
    );
    const seen = new Set<number>();
    const ties: string[] = [];
    const tied = tiedWith(order);
    for (const entry of order) {
        const others = tied.get(entry.slot);
        if (!others || seen.has(entry.slot)) continue;
        for (const other of [entry, ...others]) seen.add(other.slot);
        ties.push(`${listed([entry, ...others].map(name))} are tied at ${entry.speed} and move in random order`);
    }
    return (
        `the order, first to move first${trickRoom ? " under Trick Room (slowest first)" : " with no Trick Room"}, ` +
        `is now ${rows.join(", ")}${ties.length ? `; ${ties.join("; ")}` : ""}.`
    );
}

/** Abilities that can change Speed; the row names them. */
const SPEED_ABILITIES = new Set([
    "swiftswim",
    "chlorophyll",
    "sandrush",
    "slushrush",
    "unburden",
    "quickfeet",
    "surgesurfer",
    "protosynthesis",
    "quarkdrive",
    "slowstart",
]);
export const affectsSpeed = (ability: string) =>
    SPEED_ABILITIES.has(ability.toLowerCase().replace(/[^a-z0-9]/g, ""));

/** The part of a set the ladder shows, in words. */
export function setLine(entry: SpeedEntry): string {
    return [
        entry.nature,
        `${entry.speedStatPoints} Speed ${entry.speedStatPoints === 1 ? "point" : "points"}`,
        entry.item ?? "no item",
        ...(affectsSpeed(entry.ability) ? [entry.ability] : []),
    ].join(" · ");
}

/**
 * Rows whose set differs between two results. A recalculation sends the same
 * request, and whatever the request left out is filled in from usage
 * statistics again, so a set can change under the user.
 */
export function changedSets(before: SpeedEntry[], after: SpeedEntry[]): SpeedEntry[] {
    const old = new Map(before.map((entry) => [entry.slot, entry]));
    return after
        .filter((entry) => {
            const was = old.get(entry.slot);
            return (
                was !== undefined &&
                (was.nature !== entry.nature ||
                    was.speedStatPoints !== entry.speedStatPoints ||
                    was.item !== entry.item ||
                    was.ability !== entry.ability)
            );
        })
        .sort((a, b) => a.slot - b.slot);
}

/** compare_speed arguments the view can change one Pokémon's Tailwind in. */
export type LadderInput = Record<string, unknown> & { pokemon: Record<string, unknown>[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether the call's arguments line up with the result, slot for slot. Names
 * are not compared: the server normalises them ("lando-t" comes back as
 * "Landorus-Therian").
 */
export function isLadderInput(
    input: Record<string, unknown> | null | undefined,
    data: SpeedLadderData,
): input is LadderInput {
    if (!input || !Array.isArray(input.pokemon)) return false;
    const pokemon: unknown[] = input.pokemon;
    return (
        pokemon.length === data.order.length &&
        pokemon.every((entry) => isObject(entry) && typeof entry.pokemon === "string") &&
        data.order.every((entry) => entry.slot < pokemon.length)
    );
}

/** A copy of the arguments with Tailwind flipped for one slot and nothing else changed. */
export function withTailwindToggled(input: LadderInput, slot: number): LadderInput {
    return {
        ...input,
        pokemon: input.pokemon.map((entry, index) =>
            index === slot ? { ...entry, tailwind: !entry.tailwind } : entry,
        ),
    };
}

export interface LadderState {
    /** The last good result. */
    data: SpeedLadderData;
    trickRoom: boolean;
    /** Tailwind as the user last set it, by slot; null when the view is read-only. */
    tailwind: boolean[] | null;
    /** What is being recalculated, in words, or null. */
    pending: string | null;
    /** Why the last recalculation failed, or null. */
    error: string | null;
    /** Sets the last recalculation filled in differently, in words, or null. */
    notice: string | null;
}

export interface LadderStore {
    getState(): LadderState;
    subscribe(listener: () => void): () => void;
    setTrickRoom(on: boolean): void;
    toggleTailwind(slot: number): Promise<void>;
    /**
     * Retire the store: it stops changing, drops in-flight responses and
     * never tells the model again. Call it when the view replaces the store
     * or unmounts, so an old request can't report an order nobody sees.
     */
    dispose(): void;
}

/**
 * State behind the view. Trick Room is applied here, with no server call:
 * every recalculation sends the original arguments with only `tailwind`
 * changed, and the `trickRoom` of a result is ignored after the first.
 *
 * Tailwind needs the server. Each toggle sends the arguments as the user now
 * wants them, including toggles still in flight, and only the newest
 * request's response is used. A failure returns to the last good arguments
 * and keeps the last good ladder.
 */
export function createLadderStore(options: {
    data: SpeedLadderData;
    input?: Record<string, unknown> | null;
    recalculate?: Recalculate<SpeedLadderData>;
    tellModel?: TellModel;
    trickRoom?: boolean;
}): LadderStore {
    const { recalculate, tellModel } = options;
    const interactive = Boolean(recalculate) && isLadderInput(options.input, options.data);
    /** Arguments of the result on screen, and the arguments the user has asked for. */
    let committed = interactive ? (options.input as LadderInput) : null;
    let wanted = committed;
    let latest = 0;
    let disposed = false;
    /** The model's own result, which every changed-set notice compares against. */
    const original = options.data.order;
    const flags = (input: LadderInput | null) =>
        input ? input.pokemon.map((entry) => Boolean(entry.tailwind)) : null;

    let state: LadderState = {
        data: options.data,
        trickRoom: options.trickRoom ?? options.data.trickRoom,
        tailwind: flags(wanted),
        pending: null,
        error: null,
        notice: null,
    };
    const listeners = new Set<() => void>();
    const set = (patch: Partial<LadderState>) => {
        state = { ...state, ...patch };
        for (const listener of listeners) listener();
    };
    const tell = (change: string) =>
        tellModel?.(
            `In the Speed ladder view the user ${change}: ` +
                describeLadder(moveOrder(state.data.order, state.trickRoom), state.trickRoom) +
                (state.notice ? ` ${state.notice}` : ""),
        );

    return {
        getState: () => state,
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        dispose() {
            disposed = true;
            listeners.clear();
        },
        setTrickRoom(on) {
            if (disposed || on === state.trickRoom) return;
            set({ trickRoom: on });
            tell(`switched Trick Room ${on ? "on" : "off"}`);
        },
        async toggleTailwind(slot) {
            if (disposed || !recalculate || !wanted || !wanted.pokemon[slot]) return;
            const sent = withTailwindToggled(wanted, slot);
            wanted = sent;
            const request = ++latest;
            const on = Boolean(sent.pokemon[slot].tailwind);
            const name =
                slotLabels(state.data.order).get(slot) ?? `entry ${slot + 1}`;
            set({
                tailwind: flags(sent),
                pending: `Recalculating with Tailwind ${on ? "on" : "off"} for ${name}…`,
                error: null,
            });
            const result = await recalculate(sent).catch(() => ({
                ok: false as const,
                message: "That recalculation failed.",
            }));
            // A newer toggle is in flight; its request carries this change too.
            // A retired store shows nothing, so it has nothing to report either.
            if (disposed || request !== latest) return;
            const matches = result.ok && isLadderInput(sent, result.data);
            if (!result.ok || !matches) {
                wanted = committed;
                set({
                    tailwind: flags(committed),
                    pending: null,
                    error: result.ok ? "That recalculation returned a different list." : result.message,
                });
                return;
            }
            committed = sent;
            const labels = slotLabels(result.data.order);
            // Against the original result, so the notice stays while a refilled
            // set is on screen, whatever happened in between.
            const before = new Map(original.map((entry) => [entry.slot, entry]));
            const refilled = changedSets(original, result.data.order).map((entry) => {
                const line = setLine(entry).replaceAll(" · ", ", ");
                // setLine names only Speed abilities; name any other that changed.
                const abilityChanged = before.get(entry.slot)?.ability !== entry.ability;
                const ability = abilityChanged && !line.includes(entry.ability) ? `, ${entry.ability}` : "";
                return `${labels.get(entry.slot) ?? entry.pokemon} (now ${line}${ability})`;
            });
            set({
                data: result.data,
                pending: null,
                error: null,
                notice: refilled.length
                    ? `The recalculation filled in a different set than the original result for ${listed(refilled)}, from current usage statistics.`
                    : null,
            });
            tell(`turned ${on ? "on" : "off"} Tailwind for ${name}`);
        },
    };
}
