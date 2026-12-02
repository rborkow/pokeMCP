/**
 * A real compare_speed call (2026-12-01), for the preview page and tests: the
 * arguments and the result. Production predated the `slot` field then, so
 * `slot` (the entry's index in the request's `pokemon` list) was added by hand.
 */
import type { SpeedLadderData } from "./types.js";

export const SPEED_LADDER_INPUT: Record<string, unknown> = {
    "pokemon": [
        {
            "pokemon": "Sneasler",
            "tailwind": true
        },
        {
            "pokemon": "Garchomp",
            "item": "Choice Scarf"
        },
        {
            "pokemon": "Kingambit"
        },
        {
            "pokemon": "Dragonite"
        },
        {
            "pokemon": "Incineroar"
        },
        {
            "pokemon": "Whimsicott"
        },
        {
            "pokemon": "Sinistcha"
        }
    ]
};

export const SPEED_LADDER_FIXTURE: SpeedLadderData = {
    "format": "champions-regmc",
    "formatName": "Pokémon Champions — Regulation M-C",
    "trickRoom": false,
    "order": [
        {
            "slot": 0,
            "pokemon": "Sneasler",
            "speed": 344,
            "speedStat": 172,
            "nature": "Adamant",
            "speedStatPoints": 32,
            "ability": "Unburden",
            "item": "White Herb",
            "conditions": [
                "Tailwind"
            ]
        },
        {
            "slot": 1,
            "pokemon": "Garchomp",
            "speed": 231,
            "speedStat": 154,
            "nature": "Adamant",
            "speedStatPoints": 32,
            "ability": "Rough Skin",
            "item": "Choice Scarf",
            "conditions": []
        },
        {
            "slot": 5,
            "pokemon": "Whimsicott",
            "speed": 184,
            "speedStat": 184,
            "nature": "Timid",
            "speedStatPoints": 32,
            "ability": "Prankster",
            "item": "Focus Sash",
            "conditions": []
        },
        {
            "slot": 3,
            "pokemon": "Dragonite",
            "speed": 127,
            "speedStat": 127,
            "nature": "Adamant",
            "speedStatPoints": 27,
            "ability": "Inner Focus",
            "item": "Life Orb",
            "conditions": []
        },
        {
            "slot": 6,
            "pokemon": "Sinistcha",
            "speed": 91,
            "speedStat": 91,
            "nature": "Bold",
            "speedStatPoints": 1,
            "ability": "Hospitality",
            "item": "Colbur Berry",
            "conditions": []
        },
        {
            "slot": 4,
            "pokemon": "Incineroar",
            "speed": 72,
            "speedStat": 72,
            "nature": "Sassy",
            "speedStatPoints": 0,
            "ability": "Intimidate",
            "item": "Sitrus Berry",
            "conditions": []
        },
        {
            "slot": 2,
            "pokemon": "Kingambit",
            "speed": 70,
            "speedStat": 70,
            "nature": "Adamant",
            "speedStatPoints": 0,
            "ability": "Defiant",
            "item": "Chople Berry",
            "conditions": []
        }
    ],
    "ties": [],
    "conditions": [],
    "assumptions": [
        "level 50",
        "Sneasler: Adamant, 2 HP / 32 Atk / 32 Spe (most common in Champions Reg M-C usage; no spread was given)",
        "Sneasler: Unburden (most common in Champions Reg M-C usage; no ability was given)",
        "Sneasler: White Herb (most common in Champions Reg M-C usage; no item was given)",
        "Garchomp: Adamant, 2 HP / 32 Atk / 32 Spe (most common in Champions Reg M-C usage; no spread was given)",
        "Garchomp: Rough Skin (most common in Champions Reg M-C usage; no ability was given)",
        "Kingambit: Adamant, 32 HP / 32 Atk / 2 SpD (most common in Champions Reg M-C usage; no spread was given)",
        "Kingambit: Defiant (most common in Champions Reg M-C usage; no ability was given)",
        "Kingambit: Chople Berry (most common in Champions Reg M-C usage; no item was given)",
        "Dragonite: Adamant, 7 HP / 32 Atk / 27 Spe (most common in Champions Reg M-C usage; no spread was given)",
        "Dragonite: Inner Focus (most common in Champions Reg M-C usage; no ability was given)",
        "Dragonite: Life Orb (most common in Champions Reg M-C usage; no item was given)",
        "Incineroar: Sassy, 31 HP / 15 Def / 20 SpD (most common in Champions Reg M-C usage; no spread was given)",
        "Incineroar: Intimidate (most common in Champions Reg M-C usage; no ability was given)",
        "Incineroar: Sitrus Berry (most common in Champions Reg M-C usage; no item was given)",
        "Whimsicott: Timid, 2 HP / 32 SpA / 32 Spe (most common in Champions Reg M-C usage; no spread was given)",
        "Whimsicott: Prankster (most common in Champions Reg M-C usage; no ability was given)",
        "Whimsicott: Focus Sash (most common in Champions Reg M-C usage; no item was given)",
        "Sinistcha: Bold, 32 HP / 14 Def / 19 SpD / 1 Spe (most common in Champions Reg M-C usage; no spread was given)",
        "Sinistcha: Hospitality (most common in Champions Reg M-C usage; no ability was given)",
        "Sinistcha: Colbur Berry (most common in Champions Reg M-C usage; no item was given)"
    ]
};
