/**
 * Transparency metadata for held-item effects in Pokémon Champions matchup
 * calculations.
 *
 * Separates:
 * - `appliedEffects`: held-item effects that actually changed this calculation.
 * - `unsupportedEffects`: held-item effects excluded from single-hit arithmetic
 *   (survival items, threshold healing, attacker recoil/chip, etc.).
 * - `calculationWarnings`: actionable notes about missing battle state for
 *   conditional items, item suppression (Klutz/Unnerve), or KO-chance caveats.
 */

import { toID } from "../data-loader.js";
import type { FieldInput, SetEcho } from "./matchup.js";

type Calc = any;

export interface ItemTransparency {
    appliedEffects: string[];
    unsupportedEffects: string[];
    calculationWarnings: string[];
    koIncludesRecovery: boolean;
    koIncludesSurvival: boolean;
}

const TYPE_BOOST_ITEMS: Readonly<Record<string, string>> = {
    blackbelt: "Fighting",
    blackglasses: "Dark",
    charcoal: "Fire",
    dragonfang: "Dragon",
    fairyfeather: "Fairy",
    hardstone: "Rock",
    magnet: "Electric",
    metalcoat: "Steel",
    miracleseed: "Grass",
    mysticwater: "Water",
    nevermeltice: "Ice",
    poisonbarb: "Poison",
    sharpbeak: "Flying",
    silkscarf: "Normal",
    silverpowder: "Bug",
    softsand: "Ground",
    spelltag: "Ghost",
    twistedspoon: "Psychic",
};

const RESIST_BERRIES: Readonly<Record<string, string>> = {
    babiriberry: "Steel",
    chartiberry: "Rock",
    chilanberry: "Normal",
    chopleberry: "Fighting",
    cobaberry: "Flying",
    colburberry: "Dark",
    habanberry: "Dragon",
    kasibberry: "Ghost",
    kebiaberry: "Poison",
    occaberry: "Fire",
    passhoberry: "Water",
    payapaberry: "Psychic",
    rindoberry: "Grass",
    roseliberry: "Fairy",
    shucaberry: "Ground",
    tangaberry: "Bug",
    wacanberry: "Electric",
    yacheberry: "Ice",
};

const TERRAIN_SEEDS: Readonly<Record<string, { terrain: string; stat: string }>> = {
    electricseed: { terrain: "electric", stat: "Defense" },
    grassyseed: { terrain: "grassy", stat: "Defense" },
    mistyseed: { terrain: "misty", stat: "Special Defense" },
    psychicseed: { terrain: "psychic", stat: "Special Defense" },
};

function hasKlutz(set: SetEcho): boolean {
    return toID(set.ability) === "klutz";
}

function effectiveTypeMultiplier(gen: Calc, moveType: string, defenderTypes: string[]): number {
    const chart = gen.types.get(toID(moveType))?.effectiveness ?? {};
    let mult = 1;
    for (const type of defenderTypes) {
        if (typeof chart[type] === "number") mult *= chart[type];
    }
    return mult;
}

/**
 * Inspect a completed `calculate_damage` run and classify every held-item
 * effect on both sides.
 */
export function analyzeDamageItemEffects(params: {
    gen: Calc;
    attacker: SetEcho;
    defender: SetEcho;
    result: Calc;
    field: FieldInput;
    ko?: { hits: number | null; chancePercent: number | null; text: string };
    defenderTypes: string[];
}): ItemTransparency {
    const { gen, attacker, defender, result, field, ko, defenderTypes } = params;
    const appliedEffects: string[] = [];
    const unsupportedEffects: string[] = [];
    const calculationWarnings: string[] = [];

    const move = result.move;
    const moveName: string = move.name;
    const moveCategory: string = move.category;
    const moveType: string = move.type;
    const isStatus = moveCategory === "Status";
    const hitsPhysical = move.overrideDefensiveStat === "def" || moveCategory === "Physical";
    const rawDesc = result.rawDesc ?? {};
    const [, maxDamage] = result.range() as [number, number];
    const defenderHp = defender.stats.hp;
    const effectiveness = isStatus ? 0 : effectiveTypeMultiplier(gen, moveType, defenderTypes);

    const atkItem = attacker.item;
    const atkItemId = atkItem ? toID(atkItem) : "";
    const defItem = defender.item;
    const defItemId = defItem ? toID(defItem) : "";
    const atkKlutz = hasKlutz(attacker);
    const defKlutz = hasKlutz(defender);
    const atkUnnerve = toID(attacker.ability) === "unnerve";
    const defRipen = toID(defender.ability) === "ripen";

    // --- Klutz suppression ---
    if (atkItem && atkKlutz) {
        calculationWarnings.push(`${attacker.pokemon}'s Klutz suppresses ${atkItem}`);
    }
    if (defItem && defKlutz) {
        calculationWarnings.push(`${defender.pokemon}'s Klutz suppresses ${defItem}`);
    }

    // --- Attacker held item ---
    if (atkItem && !atkKlutz && !isStatus) {
        if (atkItemId === "choiceband") {
            if (moveCategory === "Physical" && moveName !== "Body Press") {
                appliedEffects.push(`${attacker.pokemon}: Choice Band (1.5× Attack)`);
            }
        } else if (atkItemId === "choicespecs") {
            if (moveCategory === "Special") {
                appliedEffects.push(`${attacker.pokemon}: Choice Specs (1.5× Special Attack)`);
            }
        } else if (atkItemId === "lifeorb") {
            if (maxDamage > 0) {
                appliedEffects.push(`${attacker.pokemon}: Life Orb (~1.3× damage)`);
                if (toID(attacker.ability) !== "sheerforce" || !move.secondaries) {
                    unsupportedEffects.push(
                        `${attacker.pokemon}: Life Orb 10% max HP recoil to the attacker is not modeled in defender damage`,
                    );
                }
            }
        } else if (atkItemId === "expertbelt") {
            if (effectiveness > 1 && maxDamage > 0) {
                appliedEffects.push(
                    `${attacker.pokemon}: Expert Belt (1.2× super-effective damage)`,
                );
            }
        } else if (atkItemId === "muscleband") {
            if (moveCategory === "Physical" && maxDamage > 0) {
                appliedEffects.push(`${attacker.pokemon}: Muscle Band (~1.1× physical move power)`);
            }
        } else if (atkItemId === "wiseglasses") {
            if (moveCategory === "Special" && maxDamage > 0) {
                appliedEffects.push(`${attacker.pokemon}: Wise Glasses (~1.1× special move power)`);
            }
        } else if (atkItemId === "normalgem") {
            if (moveType === "Normal" && maxDamage > 0) {
                appliedEffects.push(
                    `${attacker.pokemon}: Normal Gem (1.3× Normal move power, one-time consumable)`,
                );
                if (ko?.hits && ko.hits >= 2) {
                    calculationWarnings.push(
                        `${attacker.pokemon}: Normal Gem is consumed on the first hit; multi-hit KO probabilities assume its 1.3× boost applies on every turn`,
                    );
                }
            }
        } else if (TYPE_BOOST_ITEMS[atkItemId]) {
            const boostedType = TYPE_BOOST_ITEMS[atkItemId];
            if (moveType === boostedType && maxDamage > 0) {
                appliedEffects.push(
                    `${attacker.pokemon}: ${atkItem} (1.2× ${boostedType}-type move power)`,
                );
            }
        } else if (atkItemId === "lightball") {
            if (attacker.pokemon.includes("Pikachu") && maxDamage > 0) {
                appliedEffects.push(
                    `${attacker.pokemon}: Light Ball (2.0× Attack and Special Attack)`,
                );
            }
        } else if (atkItemId === "metronome") {
            const count = field.metronomeCount;
            if (count && count >= 2) {
                const multiplier = Math.min(2, 1 + (count - 1) * 0.2);
                appliedEffects.push(
                    `${attacker.pokemon}: Metronome (${multiplier.toFixed(1)}× damage on consecutive use #${count})`,
                );
            } else {
                unsupportedEffects.push(
                    `${attacker.pokemon}: Metronome consecutive-use boost (+20% per use, up to 2.0×) defaults to 1st use (1.0×); pass field.metronomeCount (2–6) for consecutive uses`,
                );
            }
        } else if (atkItemId === "weaknesspolicy") {
            if (!attacker.boosts?.atk && !attacker.boosts?.spa) {
                calculationWarnings.push(
                    `${attacker.pokemon}: Weakness Policy does not auto-boost; pass boosts (e.g. { atk: 2 } or { spa: 2 }) if already triggered`,
                );
            }
        } else if (atkItemId === "flameorb") {
            if (attacker.status !== "burn") {
                calculationWarnings.push(
                    `${attacker.pokemon}: Flame Orb does not auto-apply burn; pass status: "burn" if already active`,
                );
            }
        } else if (atkItemId === "toxicorb") {
            unsupportedEffects.push(
                `${attacker.pokemon}: Toxic Orb inflicts Badly Poisoned at end of turn; toxic status is not an input option`,
            );
        } else if (atkItemId === "mirrorherb" || atkItemId === "adrenalineorb") {
            if (!attacker.boosts || Object.keys(attacker.boosts).length === 0) {
                calculationWarnings.push(
                    `${attacker.pokemon}: ${atkItem} does not auto-boost; pass explicit boosts if already triggered`,
                );
            }
        } else if (atkItemId === "scopelens" || atkItemId === "leek") {
            if (!field.criticalHit) {
                calculationWarnings.push(
                    `${attacker.pokemon}: ${atkItem} increases critical-hit rate; pass field.criticalHit: true to calculate a critical hit`,
                );
            }
        } else if (atkItemId === "shellbell") {
            unsupportedEffects.push(
                `${attacker.pokemon}: Shell Bell attacker recovery (1/8 of damage dealt) is not modeled in defender damage`,
            );
        } else if (atkItemId === "bindingband") {
            if (
                /^(Bind|Clamp|Fire Spin|Infestation|Magma Storm|Sand Tomb|Snap Trap|Thunder Cage|Whirlpool|Wrap)$/.test(
                    moveName,
                )
            ) {
                appliedEffects.push(
                    `${attacker.pokemon}: Binding Band (1/6 max HP end-of-turn trapping damage in KO probability)`,
                );
            }
        }

        if (moveName === "Fling" && maxDamage > 0) {
            appliedEffects.push(
                `${attacker.pokemon}: Fling base power (${move.bp}) derived from ${atkItem}`,
            );
        }
    }

    if (!atkItem && moveName === "Acrobatics" && maxDamage > 0) {
        appliedEffects.push(`${attacker.pokemon}: Acrobatics doubled base power (no held item)`);
    }

    // --- Defender held item ---
    if (defItem && !defKlutz && !isStatus) {
        if (defItemId === "assaultvest") {
            if (!hitsPhysical) {
                appliedEffects.push(`${defender.pokemon}: Assault Vest (1.5× Special Defense)`);
            }
        } else if (RESIST_BERRIES[defItemId]) {
            const berryType = RESIST_BERRIES[defItemId];
            const triggers = moveType === berryType && (effectiveness > 1 || moveType === "Normal");
            if (triggers) {
                if (atkUnnerve) {
                    calculationWarnings.push(
                        `${attacker.pokemon}'s Unnerve prevents ${defender.pokemon}'s ${defItem} from activating`,
                    );
                } else {
                    const reduction = defRipen ? "0.25× (Ripen)" : "0.5×";
                    appliedEffects.push(
                        `${defender.pokemon}: ${defItem} (${reduction} ${berryType}-type damage on first hit)`,
                    );
                    if (ko?.hits && ko.hits >= 2) {
                        calculationWarnings.push(
                            `${defender.pokemon}: ${defItem} is consumed on the first hit; multi-hit KO probabilities assume its reduction applies on every turn`,
                        );
                    }
                }
            }
        } else if (defItemId === "airballoon") {
            if (moveType === "Ground") {
                appliedEffects.push(`${defender.pokemon}: Air Balloon (Ground immunity)`);
            }
        } else if (defItemId === "ironball") {
            if (moveType === "Ground" && defenderTypes.includes("Flying")) {
                appliedEffects.push(
                    `${defender.pokemon}: Iron Ball (grounds holder, enabling neutral Ground damage)`,
                );
            }
        } else if (TERRAIN_SEEDS[defItemId]) {
            const seed = TERRAIN_SEEDS[defItemId];
            if (field.terrain === seed.terrain) {
                appliedEffects.push(
                    `${defender.pokemon}: ${defItem} (+1 ${seed.stat} applied and seed consumed in ${seed.terrain} terrain)`,
                );
            }
        } else if (defItemId === "focussash") {
            if (maxDamage >= defenderHp && !(move.hits && move.hits > 1)) {
                unsupportedEffects.push(
                    `${defender.pokemon}: Focus Sash prevents a 1-hit KO from full HP (leaving 1 HP, except against multi-hit moves); raw damage rolls and KO chance do not include Focus Sash survival`,
                );
                calculationWarnings.push(
                    `KO probability does not include ${defender.pokemon}'s Focus Sash survival from full HP`,
                );
            }
        } else if (defItemId === "focusband") {
            if (maxDamage >= defenderHp) {
                unsupportedEffects.push(
                    `${defender.pokemon}: Focus Band (10% chance to survive a fatal hit at 1 HP) is not included in KO probabilities`,
                );
                calculationWarnings.push(
                    `KO probability does not include ${defender.pokemon}'s Focus Band survival chance`,
                );
            }
        } else if (defItemId === "sitrusberry") {
            if (atkUnnerve) {
                calculationWarnings.push(
                    `${attacker.pokemon}'s Unnerve prevents ${defender.pokemon}'s Sitrus Berry from activating`,
                );
            } else if (maxDamage > 0 && (!ko || ko.hits !== 1 || (ko.chancePercent ?? 0) < 100)) {
                const healText = defRipen ? "50% max HP (Ripen)" : "25% max HP";
                unsupportedEffects.push(
                    `${defender.pokemon}: Sitrus Berry one-time recovery (${healText} at ≤50% HP) is not included in multi-hit KO probabilities`,
                );
                calculationWarnings.push(
                    `KO probability does not include ${defender.pokemon}'s Sitrus Berry recovery`,
                );
            }
        } else if (defItemId === "oranberry") {
            if (atkUnnerve) {
                calculationWarnings.push(
                    `${attacker.pokemon}'s Unnerve prevents ${defender.pokemon}'s Oran Berry from activating`,
                );
            } else if (maxDamage > 0 && (!ko || ko.hits !== 1 || (ko.chancePercent ?? 0) < 100)) {
                const healText = defRipen ? "20 HP (Ripen)" : "10 HP";
                unsupportedEffects.push(
                    `${defender.pokemon}: Oran Berry one-time recovery (${healText} at ≤50% HP) is not included in multi-hit KO probabilities`,
                );
            }
        } else if (defItemId === "leftovers") {
            if (moveName !== "Knock Off" || toID(defender.ability) === "stickyhold") {
                appliedEffects.push(
                    `${defender.pokemon}: Leftovers (1/16 max HP end-of-turn recovery in multi-hit KO probabilities)`,
                );
            }
        } else if (defItemId === "rockyhelmet") {
            if (move.flags?.contact && maxDamage > 0) {
                unsupportedEffects.push(
                    `${defender.pokemon}: Rocky Helmet contact recoil (1/6 of attacker's max HP) is not modeled in defender damage`,
                );
            }
        } else if (defItemId === "weaknesspolicy") {
            if (effectiveness > 1 && maxDamage > 0) {
                calculationWarnings.push(
                    `Super-effective hit triggers ${defender.pokemon}'s Weakness Policy (+2 Atk / +2 SpA) after damage if it survives`,
                );
            }
        } else if (defItemId === "flameorb") {
            if (defender.status !== "burn") {
                calculationWarnings.push(
                    `${defender.pokemon}: Flame Orb does not auto-apply burn; pass status: "burn" if already active`,
                );
            }
        } else if (defItemId === "toxicorb") {
            unsupportedEffects.push(
                `${defender.pokemon}: Toxic Orb inflicts Badly Poisoned at end of turn; toxic status is not an input option`,
            );
        }

        if (moveName === "Knock Off" && maxDamage > 0) {
            const itemData = gen.items.get(defItemId);
            const isMatchingMegaStone = Boolean(
                itemData?.megaStone &&
                    (itemData.megaStone[defender.pokemon] ||
                        Object.values(itemData.megaStone).includes(defender.pokemon)),
            );
            if (!isMatchingMegaStone) {
                appliedEffects.push(
                    `${attacker.pokemon}: Knock Off 1.5× base power boost (${defender.pokemon} holds removable ${defItem})`,
                );
            } else {
                appliedEffects.push(
                    `${defender.pokemon}: ${defItem} cannot be knocked off (no 1.5× Knock Off boost)`,
                );
            }
        }
    }

    // Terrain Seed on attacker in matching terrain
    if (atkItem && !atkKlutz && TERRAIN_SEEDS[atkItemId]) {
        const seed = TERRAIN_SEEDS[atkItemId];
        if (field.terrain === seed.terrain) {
            appliedEffects.push(
                `${attacker.pokemon}: ${atkItem} (+1 ${seed.stat} applied and seed consumed in ${seed.terrain} terrain)`,
            );
        }
    }

    // Determine whether KO probability included end-of-turn recovery
    const koText = ko?.text ?? "";
    const koIncludesRecovery =
        /recovery|Poison Heal/i.test(koText) ||
        (defItemId === "leftovers" &&
            !defKlutz &&
            (moveName !== "Knock Off" || toID(defender.ability) === "stickyhold") &&
            Boolean(ko?.hits && ko.hits >= 2));

    // Surface rawDesc defenderItem if not already noted (defensive safety net)
    void rawDesc;

    return {
        appliedEffects,
        unsupportedEffects,
        calculationWarnings,
        koIncludesRecovery,
        koIncludesSurvival: false,
    };
}

/**
 * Inspect a `compare_speed` run and classify held-item effects on every entry.
 */
export function analyzeSpeedItemEffects(
    entries: Array<{
        pokemon: string;
        ability: string;
        item: string | null;
        boosts?: Record<string, number>;
        abilityActive?: boolean;
    }>,
): {
    appliedEffects: string[];
    unsupportedEffects: string[];
    calculationWarnings: string[];
} {
    const appliedEffects: string[] = [];
    const unsupportedEffects: string[] = [];
    const calculationWarnings: string[] = [];

    for (const entry of entries) {
        if (!entry.item) continue;
        const itemId = toID(entry.item);
        const klutz = toID(entry.ability) === "klutz";
        const unburdenActive = toID(entry.ability) === "unburden" && !!entry.abilityActive;

        if (klutz && (itemId === "choicescarf" || itemId === "ironball")) {
            calculationWarnings.push(
                `${entry.pokemon}'s Klutz suppresses ${entry.item}'s Speed modifier`,
            );
            continue;
        }
        if (itemId === "choicescarf") {
            if (!unburdenActive) {
                appliedEffects.push(`${entry.pokemon}: Choice Scarf (1.5× Speed)`);
            }
        } else if (itemId === "ironball") {
            if (!unburdenActive) {
                appliedEffects.push(`${entry.pokemon}: Iron Ball (0.5× Speed)`);
            }
        } else if (itemId === "quickclaw") {
            unsupportedEffects.push(
                `${entry.pokemon}: Quick Claw (20% chance to move first in its priority bracket) is not modeled in deterministic Speed order`,
            );
            calculationWarnings.push(
                `${entry.pokemon} holds Quick Claw (20% chance to move first within the same priority bracket)`,
            );
        } else if (itemId === "adrenalineorb") {
            if (!entry.boosts?.spe) {
                calculationWarnings.push(
                    `${entry.pokemon}: Adrenaline Orb does not auto-boost; pass boosts: { spe: 1 } if Intimidate triggered`,
                );
            }
        }
    }

    return { appliedEffects, unsupportedEffects, calculationWarnings };
}
