/**
 * Preview states for the damage calculator: ?view=damage-calc, plus
 * &interactive=1 for the controls (a fake recalculation that scales the
 * fixture; &fail=1 makes it fail, &refill=1 makes it fill the defender's item
 * in differently) and &immune=1 for the no-damage result.
 */
import "./damage-calc.css";
import type { Recalculate } from "../../shared/serverTool.js";
import { percent, readControls } from "./controls.js";
import { DamageCalc } from "./DamageCalc.js";
import { DAMAGE_CALC_FIXTURE, DAMAGE_CALC_IMMUNE_FIXTURE, DAMAGE_CALC_INPUT } from "./fixture.js";
import type { DamageCalcData } from "./types.js";

const stageMultiplier = (stage: number) => (stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage));

/** A rough stand-in for the real tool: plausible numbers, not a damage formula. */
function fakeRecalculate(
    base: DamageCalcData,
    mode: "ok" | "fail" | "refill",
): Recalculate<DamageCalcData> {
    return async (args) => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (mode === "fail") return { ok: false, message: "Too many requests. Wait a moment and try again." };
        const controls = readControls(args, base.move);
        if (!controls) return { ok: false, message: "That recalculation failed." };
        const { toggles } = controls;
        const factor =
            (toggles.reflect || toggles.auroraVeil ? 2732 / 4096 : 1) *
            (toggles.helpingHand ? 1.5 : 1) *
            (toggles.friendGuard ? 0.75 : 1) *
            (toggles.criticalHit ? 1.5 : 1) *
            (toggles.singleTarget ? 4 / 3 : 1) *
            (controls.terrain === "grassy" ? 0.5 : 1) *
            (stageMultiplier(controls.attackStage) / stageMultiplier(controls.defenceStage));
        const hp = base.damage.defenderHp;
        const min = Math.floor(base.damage.min * factor);
        const max = Math.floor(base.damage.max * factor);
        const minPercent = Math.round((min / hp) * 10000) / 100;
        const maxPercent = Math.round((max / hp) * 10000) / 100;
        const hits = Math.ceil(hp / max);
        const sure = min * hits >= hp;
        const name = hits === 1 ? "OHKO" : `${hits}HKO`;
        const conditions = [
            ...(controls.weather ? [`${controls.weather[0].toUpperCase()}${controls.weather.slice(1)} weather`] : []),
            ...(controls.terrain ? [`${controls.terrain[0].toUpperCase()}${controls.terrain.slice(1)} Terrain`] : []),
            ...(toggles.reflect ? ["Reflect"] : []),
            ...(toggles.lightScreen ? ["Light Screen"] : []),
            ...(toggles.auroraVeil ? ["Aurora Veil"] : []),
            ...(toggles.helpingHand ? ["Helping Hand"] : []),
            ...(toggles.friendGuard ? ["Friend Guard"] : []),
            ...(toggles.criticalHit ? ["critical hit"] : []),
        ];
        const boosts = (stage: number, stat: string) => (stage ? { boosts: { [stat]: stage } } : {});
        return {
            ok: true,
            data: {
                ...base,
                attacker: { ...base.attacker, ...boosts(controls.attackStage, "atk") },
                defender: {
                    ...base.defender,
                    ...(mode === "refill" ? { item: "Leftovers" } : {}),
                    ...boosts(controls.defenceStage, "def"),
                },
                damage: { min, max, minPercent, maxPercent, defenderHp: hp },
                knockOut: {
                    hits,
                    chancePercent: sure ? 100 : 50,
                    text: sure ? `guaranteed ${name}` : `50% chance to ${name}`,
                },
                description:
                    `${base.description.split(":")[0]}: ${min}-${max} ` +
                    `(${percent(minPercent)} - ${percent(maxPercent)}%) -- preview estimate`,
                conditions,
            },
        };
    };
}

export function preview(params: URLSearchParams) {
    if (params.get("immune") === "1") return <DamageCalc data={DAMAGE_CALC_IMMUNE_FIXTURE} />;
    if (params.get("interactive") !== "1") return <DamageCalc data={DAMAGE_CALC_FIXTURE} />;
    return (
        <DamageCalc
            data={DAMAGE_CALC_FIXTURE}
            input={DAMAGE_CALC_INPUT}
            recalculate={
                RECALCULATE[
                    params.get("fail") === "1" ? "fail" : params.get("refill") === "1" ? "refill" : "ok"
                ]
            }
            tellModel={(summary) => console.log(summary)}
        />
    );
}

// Module constants, so a re-render doesn't hand the card a new function.
const RECALCULATE = {
    ok: fakeRecalculate(DAMAGE_CALC_FIXTURE, "ok"),
    fail: fakeRecalculate(DAMAGE_CALC_FIXTURE, "fail"),
    refill: fakeRecalculate(DAMAGE_CALC_FIXTURE, "refill"),
};
