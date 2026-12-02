/**
 * Speed ladder: the Pokémon of one compare_speed call in the order they move,
 * each with its final Speed, a bar on a shared scale and what made the number.
 * Every state is written out as well as drawn (DESIGN.md: colour alone never
 * carries meaning).
 *
 * Rows are identified by `slot`, the entry's index in the request: the tool
 * allows the same Pokémon twice with two sets.
 *
 * Everything here renders through Preact text nodes. Names, items and
 * conditions echo what the caller typed, so nothing may be written as HTML.
 */
import { useEffect, useMemo, useReducer, useRef, useLayoutEffect } from "preact/hooks";
import type { Recalculate, TellModel } from "../../shared/serverTool.js";
import {
    createLadderStore,
    headline,
    type LadderState,
    listed,
    moveOrder,
    ordinal,
    setLine,
    slotLabels,
    tiedWith,
} from "./ladder.js";
import type { SpeedEntry, SpeedLadderData } from "./types.js";

/**
 * Stateful view: holds the Trick Room switch and the Tailwind recalculations.
 * Without `recalculate`, or without arguments that line up with the result,
 * it is read-only: the Trick Room switch still works, the Tailwind buttons
 * are not rendered.
 */
export function SpeedLadder({
    data,
    input = null,
    recalculate,
    tellModel,
    initialTrickRoom,
}: {
    data: SpeedLadderData;
    /** The tool call's arguments, when the host sent them. */
    input?: Record<string, unknown> | null;
    recalculate?: Recalculate<SpeedLadderData>;
    tellModel?: TellModel;
    initialTrickRoom?: boolean;
}) {
    // The store outlives re-renders but starts again for a new result, or when
    // the arguments arrive after the result. The callbacks go through a ref so
    // a new function identity doesn't reset it.
    const callbacks = useRef({ recalculate, tellModel });
    callbacks.current = { recalculate, tellModel };
    const canRecalculate = Boolean(recalculate);
    const store = useMemo(
        () =>
            createLadderStore({
                data,
                input,
                trickRoom: initialTrickRoom,
                recalculate: canRecalculate
                    ? (args) =>
                          callbacks.current.recalculate?.(args) ??
                          Promise.resolve({ ok: false, message: "That recalculation failed." })
                    : undefined,
                tellModel: (summary) => callbacks.current.tellModel?.(summary),
            }),
        [data, input, canRecalculate, initialTrickRoom],
    );
    const [, redraw] = useReducer((count: number) => count + 1, 0);
    // A layout effect, so a replaced store is disposed before any later
    // microtask can resolve its request and report a stale order.
    useLayoutEffect(() => {
        const unsubscribe = store.subscribe(() => redraw(0));
        // A replaced store must not apply or report a response still in flight.
        return () => {
            unsubscribe();
            store.dispose();
        };
    }, [store]);

    return (
        <SpeedLadderView
            {...store.getState()}
            onTrickRoom={(on) => store.setTrickRoom(on)}
            onTailwind={(slot) => void store.toggleTailwind(slot)}
        />
    );
}

const percent = (value: number, max: number) =>
    `${Math.max(0, Math.min(100, (value / max) * 100)).toFixed(1)}%`;

/** Pure view: everything on screen follows from the props. */
export function SpeedLadderView({
    data,
    trickRoom,
    tailwind,
    pending,
    error,
    notice,
    onTrickRoom,
    onTailwind,
}: LadderState & {
    onTrickRoom?: (on: boolean) => void;
    onTailwind?: (slot: number) => void;
}) {
    const order = moveOrder(data.order, trickRoom);
    const normalPlace = new Map(
        moveOrder(data.order, false).map((entry, index) => [entry.slot, index]),
    );
    const labels = slotLabels(order);
    const label = (entry: SpeedEntry) => labels.get(entry.slot) ?? entry.pokemon;
    const ties = tiedWith(order);
    const scale = Math.max(1, ...order.flatMap((entry) => [entry.speed, entry.speedStat]));
    const moved = trickRoom
        ? order.filter((entry, index) => normalPlace.get(entry.slot) !== index).length
        : 0;
    // The switch, not the result, says whether Trick Room is up.
    const field = [
        ...data.conditions.filter((condition) => condition !== "Trick Room"),
        ...(trickRoom ? ["Trick Room"] : []),
    ];

    return (
        <div class="view speed-ladder">
            <h1 class="view-title">{headline(order, trickRoom)}</h1>
            <p class="view-subtitle">
                {data.formatName ? `${data.formatName} · ` : ""}
                {field.length ? `Field: ${field.join(", ")}` : "No weather, terrain or Trick Room"}
            </p>

            <div class="sl-toolbar">
                <div class="sl-switch" role="group" aria-label="Trick Room">
                    <button
                        type="button"
                        aria-pressed={!trickRoom}
                        aria-label="Show the order without Trick Room: the fastest moves first."
                        onClick={() => onTrickRoom?.(false)}
                    >
                        No Trick Room
                    </button>
                    <button
                        type="button"
                        aria-pressed={trickRoom}
                        aria-label="Show the order under Trick Room: the slowest moves first."
                        onClick={() => onTrickRoom?.(true)}
                    >
                        Trick Room
                    </button>
                </div>
                <p class="sl-toolbar-note" aria-live="polite">
                    {trickRoom
                        ? `Slowest moves first. ${moved} of ${order.length} change place; each shows where it was without Trick Room.`
                        : "Fastest moves first. Bars share one scale."}
                </p>
            </div>

            <p class="sl-status" role="status">
                {pending}
            </p>
            {error && (
                <p class="sl-error" role="alert">
                    Couldn't recalculate, so the ladder still shows the last result. {error}
                </p>
            )}

            {notice && (
                <p class="sl-notice" role="status">
                    {notice}
                </p>
            )}

            <ol class="sl-rows" aria-busy={pending ? "true" : undefined}>
                {order.map((entry, index) => {
                    const was = normalPlace.get(entry.slot) ?? index;
                    const tied = ties.get(entry.slot);
                    const hasTailwind = tailwind ? Boolean(tailwind[entry.slot]) : false;
                    const solid = Math.min(entry.speed, entry.speedStat);
                    const changed = entry.speed !== entry.speedStat;
                    // With a Tailwind button on the row, the button says it.
                    const conditions = tailwind
                        ? entry.conditions.filter((condition) => condition !== "Tailwind")
                        : entry.conditions;
                    return (
                        <li
                            key={entry.slot}
                            class={`sl-row${tied ? " sl-row-tied" : ""}${tailwind ? " sl-row-toggle" : ""}`}
                        >
                            <span class="sl-rank">
                                <span class="sl-sr">Moves </span>
                                {ordinal(index + 1)}
                                {trickRoom && was !== index && (
                                    <span class="sl-was">
                                        <span aria-hidden="true">{was > index ? "↑" : "↓"} </span>
                                        was {ordinal(was + 1)}
                                    </span>
                                )}
                            </span>
                            <span class="sl-who">
                                <span class="sl-name">{label(entry)}</span>
                                <span class="sl-set">{setLine(entry)}</span>
                            </span>
                            <span class="sl-speed">
                                {entry.speed}
                                <span class="sl-sr"> Speed</span>
                            </span>
                            <span class="sl-meter">
                                <span class="sl-bar" aria-hidden="true">
                                    <span
                                        class="sl-bar-stat"
                                        style={{ width: percent(solid, scale) }}
                                    />
                                    {changed && (
                                        <span
                                            class={
                                                entry.speed > entry.speedStat
                                                    ? "sl-bar-gain"
                                                    : "sl-bar-loss"
                                            }
                                            style={{
                                                left: percent(solid, scale),
                                                width: percent(
                                                    Math.abs(entry.speed - entry.speedStat),
                                                    scale,
                                                ),
                                            }}
                                        />
                                    )}
                                </span>
                                {(changed || conditions.length > 0) && (
                                    <span class="sl-why">
                                        {[
                                            ...conditions,
                                            ...(changed
                                                ? [`${entry.speedStat} before modifiers`]
                                                : []),
                                        ].join(" · ")}
                                    </span>
                                )}
                            </span>
                            {tailwind && (
                                <button
                                    type="button"
                                    class="sl-tailwind"
                                    aria-pressed={hasTailwind}
                                    aria-label={`${label(entry)}'s side has Tailwind.`}
                                    onClick={() => onTailwind?.(entry.slot)}
                                >
                                    Tailwind {hasTailwind ? "on" : "off"}
                                </button>
                            )}
                            {tied && (
                                <span class="sl-tie">
                                    <strong>Speed tie</strong> with {listed(tied.map(label))} at{" "}
                                    {entry.speed}: which moves first is random each turn.
                                </span>
                            )}
                        </li>
                    );
                })}
            </ol>

            <p class="sl-foot">
                Speed decides order only among moves of the same priority.
                {tailwind
                    ? " A Tailwind button runs the same request again with that one change; anything the request left out is filled in from usage statistics again."
                    : ""}
            </p>
            {data.assumptions.length > 0 && (
                <details class="sl-assumptions">
                    <summary>Assumptions ({data.assumptions.length})</summary>
                    <ul>
                        {data.assumptions.map((line, index) => (
                            <li key={index}>{line}</li>
                        ))}
                    </ul>
                </details>
            )}
        </div>
    );
}
