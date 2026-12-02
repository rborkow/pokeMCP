/**
 * A real calculate_damage result from production (Champions Reg M-C)
 * and the arguments of the call that produced it.
 */
import type { DamageCalcData } from "./types.js";

export const DAMAGE_CALC_INPUT: Record<string, unknown> = {
    "attacker": {
        "pokemon": "Garchomp"
    },
    "defender": {
        "pokemon": "Kingambit"
    },
    "move": "Earthquake",
    "field": {
        "weather": "sand"
    }
};

export const DAMAGE_CALC_FIXTURE: DamageCalcData = {
    "format": "champions-regmc",
    "formatName": "Pokémon Champions — Regulation M-C",
    "attacker": {
        "pokemon": "Garchomp",
        "nature": "Adamant",
        "statPoints": {
            "hp": 2,
            "atk": 32,
            "def": 0,
            "spa": 0,
            "spd": 0,
            "spe": 32
        },
        "ability": "Rough Skin",
        "item": "Choice Scarf",
        "stats": {
            "hp": 185,
            "atk": 200,
            "def": 115,
            "spa": 90,
            "spd": 105,
            "spe": 154
        }
    },
    "defender": {
        "pokemon": "Kingambit",
        "nature": "Adamant",
        "statPoints": {
            "hp": 32,
            "atk": 32,
            "def": 0,
            "spa": 0,
            "spd": 2,
            "spe": 0
        },
        "ability": "Defiant",
        "item": "Chople Berry",
        "stats": {
            "hp": 207,
            "atk": 205,
            "def": 140,
            "spa": 72,
            "spd": 107,
            "spe": 70
        }
    },
    "move": {
        "name": "Earthquake",
        "type": "Ground",
        "category": "Physical",
        "basePower": 100
    },
    "damage": {
        "min": 120,
        "max": 144,
        "minPercent": 57.97,
        "maxPercent": 69.57,
        "defenderHp": 207
    },
    "knockOut": {
        "hits": 2,
        "chancePercent": 100,
        "text": "guaranteed 2HKO"
    },
    "description": "32+ Atk Garchomp Earthquake vs. 32 HP / 0 Def Kingambit: 120-144 (57.9 - 69.5%) -- guaranteed 2HKO",
    "conditions": [
        "Sand weather"
    ],
    "assumptions": [
        "level 50, doubles battle",
        "spread move hitting both opponents (75% damage); set singleTarget when one target is left",
        "Garchomp: Adamant, 2 HP / 32 Atk / 32 Spe (most common in Champions Reg M-C usage; no spread was given)",
        "Garchomp: Rough Skin (most common in Champions Reg M-C usage; no ability was given)",
        "Garchomp: Choice Scarf (most common in Champions Reg M-C usage; no item was given)",
        "Kingambit: Adamant, 32 HP / 32 Atk / 2 SpD (most common in Champions Reg M-C usage; no spread was given)",
        "Kingambit: Defiant (most common in Champions Reg M-C usage; no ability was given)",
        "Kingambit: Chople Berry (most common in Champions Reg M-C usage; no item was given)"
    ]
};

/**
 * The no-damage shape (`knockOut` absent, `noDamageReason` set): a real
 * production result for Earthquake into Corviknight (2026-12-01).
 */
export const DAMAGE_CALC_IMMUNE_FIXTURE: DamageCalcData = {
    format: "champions-regmc",
    formatName: "Pokémon Champions — Regulation M-C",
    attacker: DAMAGE_CALC_FIXTURE.attacker,
    defender: {
        pokemon: "Corviknight",
        nature: "Careful",
        statPoints: { hp: 32, atk: 1, def: 1, spa: 0, spd: 15, spe: 17 },
        ability: "Mirror Armor",
        item: "Psychic Seed",
        stats: { hp: 205, atk: 108, def: 126, spa: 65, spd: 132, spe: 104 },
    },
    move: { name: "Earthquake", type: "Ground", category: "Physical", basePower: 100 },
    damage: { min: 0, max: 0, minPercent: 0, maxPercent: 0, defenderHp: 205 },
    noDamageReason: "Corviknight is immune to Ground-type moves.",
    description: "Garchomp Earthquake vs. Corviknight: no damage",
    conditions: [],
    assumptions: [
        "level 50, doubles battle",
        "spread move hitting both opponents (75% damage); set singleTarget when one target is left",
        "Garchomp: Adamant, 2 HP / 32 Atk / 32 Spe (most common in Champions Reg M-C usage; no spread was given)",
        "Garchomp: Rough Skin (most common in Champions Reg M-C usage; no ability was given)",
        "Garchomp: Choice Scarf (most common in Champions Reg M-C usage; no item was given)",
        "Corviknight: Careful, 32 HP / 1 Atk / 1 Def / 15 SpD / 17 Spe (most common in Champions Reg M-C usage; no spread was given)",
        "Corviknight: Mirror Armor (most common in Champions Reg M-C usage; no ability was given)",
        "Corviknight: Psychic Seed (most common in Champions Reg M-C usage; no item was given)",
    ],
};
