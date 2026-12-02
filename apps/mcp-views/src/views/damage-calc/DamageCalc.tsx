/**
 * The damage calculator card for calculate_damage: the knock-out verdict, the
 * defender's HP bar with the damage range, both sets, and what the
 * calculation assumed. With a `recalculate` function and the original call's
 * arguments it also offers field conditions and stat stages to try; without
 * them it is the same card, read-only.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Recalculate, TellModel } from "../../shared/serverTool.js";
import {
    type Controls,
    MAX_STAGE,
    MIN_STAGE,
    percent,
    possessive,
    signed,
    STAT_LABELS,
    stagedStats,
    TERRAINS,
    TOGGLES,
    type ToolArguments,
    WEATHERS,
} from "./controls.js";
import { CalcSession, type SessionState } from "./session.js";
import { type DamageCalcData, type SetEcho, STAT_IDS, type StatId } from "./types.js";

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const clampPercent = (value: number) => Math.max(0, Math.min(100, value));
const range = (min: number, max: number) => (min === max ? `${min}` : `${min}–${max}`);

/** "Guaranteed 2HKO", "No damage", or the bare range when the result has no verdict. */
function headline(data: DamageCalcData): string {
    if (data.damage.max === 0) return "No damage";
    if (data.knockOut?.text) return capitalize(data.knockOut.text);
    return `${percent(data.damage.minPercent)}–${percent(data.damage.maxPercent)}% damage`;
}

function HpBar({ data }: { data: DamageCalcData }) {
    const { min, max, minPercent, maxPercent, defenderHp } = data.damage;
    const lost = clampPercent(minPercent);
    const rolled = clampPercent(maxPercent) - lost;
    const left = 100 - lost - rolled;
    const leftMin = Math.max(0, defenderHp - max);
    const leftMax = Math.max(0, defenderHp - min);
    const defender = data.defender.pokemon;

    let after: string;
    if (max === 0) after = `${defender} keeps all ${defenderHp} HP.`;
    else if (leftMax === 0) after = `${defender} is knocked out from full HP.`;
    else after = `${defender} is left with ${range(leftMin, leftMax)} HP from full.`;
    const taken =
        max === 0
            ? ""
            : `One hit takes ${range(min, max)} of ${defenderHp} HP ` +
              `(${percent(minPercent)}–${percent(maxPercent)}%). `;

    return (
        <div class="dc-hp">
            <div class="dc-bar" role="img" aria-label={`${defender}'s HP after one hit. ${taken}${after}`}>
                {left > 0 && <span class="dc-seg dc-seg-left" style={{ width: `${left}%` }} />}
                {rolled > 0 && <span class="dc-seg dc-seg-roll" style={{ width: `${rolled}%` }} />}
                {lost > 0 && <span class="dc-seg dc-seg-lost" style={{ width: `${lost}%` }} />}
                <span class="dc-tick" style={{ left: "25%" }} />
                <span class="dc-tick" style={{ left: "50%" }} />
                <span class="dc-tick" style={{ left: "75%" }} />
            </div>
            <p class="dc-hp-text">
                {taken && (
                    <>
                        One hit takes{" "}
                        <strong>
                            {range(min, max)} of {defenderHp} HP
                        </strong>
                        .{" "}
                    </>
                )}
                {after}
            </p>
            {max > 0 && (
                <ul class="dc-legend">
                    <li>
                        <span class="dc-key dc-seg-left" />
                        HP left on any roll
                    </li>
                    <li>
                        <span class="dc-key dc-seg-roll" />
                        Depends on the damage roll
                    </li>
                    <li>
                        <span class="dc-key dc-seg-lost" />
                        Lost on any roll
                    </li>
                </ul>
            )}
        </div>
    );
}

function statPoints(set: SetEcho): string {
    const spent = STAT_IDS.filter((stat) => set.statPoints[stat] > 0);
    if (spent.length === 0) return "no stat points";
    return spent.map((stat) => `${set.statPoints[stat]} ${STAT_LABELS[stat]}`).join(" / ");
}

function stages(set: SetEcho): string {
    return Object.entries(set.boosts ?? {})
        .filter(([, stage]) => stage !== 0)
        .map(([stat, stage]) => `${signed(stage)} ${STAT_LABELS[stat] ?? stat}`)
        .join(", ");
}

function SetCard({ role, set, used }: { role: string; set: SetEcho; used: StatId[] }) {
    const boosts = stages(set);
    return (
        <div class="dc-set">
            <h2>{role}</h2>
            <p class="dc-set-name">{set.pokemon}</p>
            <dl>
                <div>
                    <dt>Spread</dt>
                    <dd>
                        {set.nature}, {statPoints(set)}
                    </dd>
                </div>
                <div>
                    <dt>Ability</dt>
                    <dd>{set.ability || "None"}</dd>
                </div>
                <div>
                    <dt>Item</dt>
                    <dd>{set.item ?? "No item"}</dd>
                </div>
                {boosts && (
                    <div>
                        <dt>Stages</dt>
                        <dd>{boosts}</dd>
                    </div>
                )}
                {set.status && (
                    <div>
                        <dt>Status</dt>
                        <dd>{capitalize(set.status)}</dd>
                    </div>
                )}
                <div>
                    <dt>Stats</dt>
                    <dd class="dc-stats">
                        {STAT_IDS.map((stat) => (
                            <span key={stat} class={used.includes(stat) ? "dc-stat-used" : undefined}>
                                {STAT_LABELS[stat]} {set.stats[stat]}
                            </span>
                        ))}
                    </dd>
                </div>
            </dl>
        </div>
    );
}

const OPTION_LABELS: Record<string, string> = {
    sun: "Sun",
    rain: "Rain",
    sand: "Sand",
    snow: "Snow",
    electric: "Electric",
    grassy: "Grassy",
    misty: "Misty",
    psychic: "Psychic",
};

function Picker<T extends string>(props: {
    label: string;
    value: T | null;
    options: readonly T[];
    onChange: (value: T | null) => void;
}) {
    return (
        <label class="dc-picker">
            <span>{props.label}</span>
            <select
                value={props.value ?? ""}
                onChange={(event) => {
                    const value = event.currentTarget.value;
                    props.onChange(props.options.find((option) => option === value) ?? null);
                }}
            >
                <option value="">None</option>
                {props.options.map((option) => (
                    <option key={option} value={option}>
                        {OPTION_LABELS[option] ?? option}
                    </option>
                ))}
            </select>
        </label>
    );
}

function Stepper(props: {
    pokemon: string;
    stat: string;
    value: number;
    onChange: (value: number) => void;
}) {
    const name = `${possessive(props.pokemon)} ${STAT_LABELS[props.stat]} stage`;
    return (
        <div class="dc-stepper" role="group" aria-label={name}>
            <span class="dc-stepper-label">
                {props.pokemon} <b>{STAT_LABELS[props.stat]}</b>
            </span>
            <button
                type="button"
                aria-label={`Lower ${name}`}
                disabled={props.value <= MIN_STAGE}
                onClick={() => props.onChange(props.value - 1)}
            >
                −
            </button>
            <output aria-label={`${name}: ${signed(props.value)}`}>{signed(props.value)}</output>
            <button
                type="button"
                aria-label={`Raise ${name}`}
                disabled={props.value >= MAX_STAGE}
                onClick={() => props.onChange(props.value + 1)}
            >
                +
            </button>
        </div>
    );
}

function ControlPanel(props: {
    data: DamageCalcData;
    controls: Controls;
    changes: string[];
    pending: boolean;
    error: string | null;
    onChange: (next: Controls) => void;
    onReset: () => void;
}) {
    const { data, controls, changes, pending, error, onChange } = props;
    const stats = stagedStats(data.move.category);
    return (
        <section class="dc-controls" aria-label="Try other conditions">
            <h2>Try other conditions</h2>
            <div class="dc-row">
                <Picker
                    label="Weather"
                    value={controls.weather}
                    options={WEATHERS}
                    onChange={(weather) => onChange({ ...controls, weather })}
                />
                <Picker
                    label="Terrain"
                    value={controls.terrain}
                    options={TERRAINS}
                    onChange={(terrain) => onChange({ ...controls, terrain })}
                />
                {stats && (
                    <>
                        <Stepper
                            pokemon={data.attacker.pokemon}
                            stat={stats.attack}
                            value={controls.attackStage}
                            onChange={(attackStage) => onChange({ ...controls, attackStage })}
                        />
                        <Stepper
                            pokemon={data.defender.pokemon}
                            stat={stats.defence}
                            value={controls.defenceStage}
                            onChange={(defenceStage) => onChange({ ...controls, defenceStage })}
                        />
                    </>
                )}
            </div>
            <div class="dc-toggles" role="group" aria-label="Battle conditions">
                {TOGGLES.map(({ key, label }) => (
                    <button
                        key={key}
                        type="button"
                        aria-pressed={controls.toggles[key]}
                        onClick={() =>
                            onChange({
                                ...controls,
                                toggles: { ...controls.toggles, [key]: !controls.toggles[key] },
                            })
                        }
                    >
                        <span class="dc-check" aria-hidden="true">
                            {controls.toggles[key] ? "✓" : ""}
                        </span>
                        {key === "singleTarget" ? `${label} (spread moves only)` : label}
                    </button>
                ))}
            </div>
            <p class="dc-hint">
                Single target gives a move that hits both opponents its full damage, as when only
                one of them is left. It changes nothing for other moves.
            </p>
            <div class="dc-status">
                <p aria-live="polite">
                    {pending
                        ? "Recalculating…"
                        : changes.length > 0
                          ? `Changed from the original: ${changes.join("; ")}.`
                          : "Showing the original calculation."}
                </p>
                <button
                    type="button"
                    disabled={changes.length === 0 && !pending}
                    onClick={props.onReset}
                >
                    Reset to the original
                </button>
            </div>
            {error && (
                <p class="dc-error" role="alert">
                    <strong>That change wasn't applied.</strong> {error} The card still shows the
                    last result.
                </p>
            )}
        </section>
    );
}

const FILLED_IN = /(was|were) given\)$/;

export interface DamageCardProps extends SessionState {
    onChange?: (next: Controls) => void;
    onReset?: () => void;
}

/** The whole card from plain props: every state can be rendered without a session. */
export function DamageCard(props: DamageCardProps) {
    const { data, controls, pending } = props;
    const { attacker, defender, move, damage } = data;
    const stats = stagedStats(move.category);
    const filledIn = data.assumptions.filter((line) => FILLED_IN.test(line)).length;
    const facts = [
        `${move.type} type`,
        move.category,
        ...(move.basePower > 0 ? [`${move.basePower} base power`] : []),
        ...(data.formatName ? [data.formatName] : []),
    ];

    return (
        <article class="damage-calc view" aria-busy={pending}>
            <h1 class="view-title">
                {possessive(attacker.pokemon)} {move.name} <span class="dc-vs">vs</span>{" "}
                {defender.pokemon}
            </h1>
            <p class="view-subtitle">{facts.join(" · ")}</p>

            <section class={`dc-result${pending ? " dc-stale" : ""}`} aria-label="Result">
                <div class="dc-headline">
                    <p class="dc-verdict">{headline(data)}</p>
                    {damage.max > 0 && (
                        <p class="dc-percent">
                            {percent(damage.minPercent)}–{percent(damage.maxPercent)}%
                            <span> of its HP</span>
                        </p>
                    )}
                </div>
                {damage.max === 0 && data.noDamageReason && (
                    <p class="dc-reason">{data.noDamageReason}</p>
                )}
                <HpBar data={data} />
            </section>

            {controls && props.onChange && props.onReset ? (
                <ControlPanel
                    data={data}
                    controls={controls}
                    changes={props.changes}
                    pending={pending}
                    error={props.error}
                    onChange={props.onChange}
                    onReset={props.onReset}
                />
            ) : (
                <p class="dc-readonly">To try other conditions or stat stages, ask in the chat.</p>
            )}

            <section class="dc-sets" aria-label="The sets used">
                <SetCard role="Attacker" set={attacker} used={stats ? [stats.attack] : []} />
                <SetCard
                    role="Defender"
                    set={defender}
                    used={stats ? ["hp", stats.defence] : ["hp"]}
                />
            </section>

            <dl class="dc-facts">
                <div>
                    <dt>Conditions</dt>
                    <dd>{data.conditions.length ? data.conditions.join(", ") : "None"}</dd>
                </div>
                <div>
                    <dt>Calculation</dt>
                    <dd class="dc-desc">{data.description}</dd>
                </div>
            </dl>

            {data.assumptions.length > 0 && (
                <details class="dc-assumptions">
                    <summary>
                        What this assumed ({data.assumptions.length})
                        {filledIn > 0 && (
                            <span>
                                {" "}
                                · {filledIn} filled in because the call left{" "}
                                {filledIn === 1 ? "it" : "them"} out
                            </span>
                        )}
                    </summary>
                    <ul>
                        {data.assumptions.map((line, index) => (
                            <li key={index}>{line}</li>
                        ))}
                    </ul>
                </details>
            )}
        </article>
    );
}

export interface DamageCalcProps {
    data: DamageCalcData;
    /** The arguments of the call that produced `data`; null when the host didn't send them. */
    input?: ToolArguments | null;
    /** Calls calculate_damage again. Without it, or without `input`, the card is read-only. */
    recalculate?: Recalculate<DamageCalcData>;
    tellModel?: TellModel;
}

export function DamageCalc({ data, input, recalculate, tellModel }: DamageCalcProps) {
    // A new result, or arguments that arrive after it, start a fresh session;
    // the old one is retired by its unsubscribe and drops any late response.
    const session = useMemo(
        () => new CalcSession({ data, input, recalculate, tellModel }),
        [data, input, recalculate, tellModel],
    );
    const [, redraw] = useState(0);
    useEffect(() => session.subscribe(() => redraw((count) => count + 1)), [session]);

    return (
        <DamageCard
            {...session.state}
            onChange={(next) => session.change(next)}
            onReset={() => session.reset()}
        />
    );
}
