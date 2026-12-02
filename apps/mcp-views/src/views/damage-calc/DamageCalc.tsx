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
    describeSpread,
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
            : `One use of the move takes ${range(min, max)} of ${defenderHp} HP ` +
              `(${percent(minPercent)}–${percent(maxPercent)}%). `;

    return (
        <div class="dc-hp">
            <div class="dc-bar" role="img" aria-label={`${defender}'s HP after one use of the move. ${taken}${after}`}>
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
                        One use of the move takes{" "}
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
                    <dd>{describeSpread(set)}</dd>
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
    const stats = stagedStats(data.move);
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
                            pokemon={data[stats.attack.side].pokemon}
                            stat={stats.attack.stat}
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

/**
 * The move's type, category and base power for the subtitle. The result's
 * `move` holds the move's base values; when the calculation changed them
 * (Weather Ball in rain), the description carries the real ones right after
 * the move name, as "(100 BP Water)" or "(130 BP)", and those are shown.
 */
const ATE_ABILITIES: Record<string, string> = {
    Pixilate: "Fairy",
    Aerilate: "Flying",
    Refrigerate: "Ice",
    Galvanize: "Electric",
};

function abilityType(ability: string, moveType: string): string | undefined {
    if (moveType === "Normal" && Object.hasOwn(ATE_ABILITIES, ability)) return ATE_ABILITIES[ability];
    if (ability === "Normalize" && moveType !== "Normal") return "Normal";
    return undefined;
}

function moveFacts(data: DamageCalcData): string[] {
    const { move, description } = data;
    const at = description.indexOf(`${move.name} (`);
    const used =
        at < 0
            ? null
            : /^\((\d+(?:\.\d+)?) BP(?: ([A-Za-z]+))?\)/.exec(description.slice(at + move.name.length + 1));
    const power = used ? Number(used[1]) : move.basePower;
    // The calc doesn't annotate a type an ability changed (Pixilate's Hyper
    // Voice is Fairy with no "(… Fairy)"), so name those from the ability.
    const byAbility = used?.[2] ? undefined : abilityType(data.attacker.ability, move.type);
    const type = used?.[2] ?? byAbility ?? move.type;
    const typeChanged = type !== move.type;
    const powerChanged = power !== move.basePower;
    return [
        `${type} type${typeChanged ? " in this calculation" : ""}`,
        move.category,
        ...(power > 0
            ? [`${power} base power${powerChanged && !typeChanged ? " in this calculation" : ""}`]
            : []),
    ];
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
    const stats = stagedStats(move);
    const filledIn = data.assumptions.filter((line) => FILLED_IN.test(line)).length;
    const facts = [...moveFacts(data), ...(data.formatName ? [data.formatName] : [])];
    const attackerUsed: StatId[] = stats?.attack.side === "attacker" ? [stats.attack.stat] : [];
    const defenderUsed: StatId[] = stats
        ? ["hp", stats.defence, ...(stats.attack.side === "defender" ? [stats.attack.stat] : [])]
        : ["hp"];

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

            {props.setNotes.length > 0 && (
                <p class="dc-notice">
                    <strong>Not only your change.</strong> {props.setNotes.join(". ")}. The
                    recalculation replays the original call, and what it left out was filled in
                    from usage again.
                </p>
            )}

            <section class="dc-sets" aria-label="The sets used">
                <SetCard role="Attacker" set={attacker} used={attackerUsed} />
                <SetCard role="Defender" set={defender} used={defenderUsed} />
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
