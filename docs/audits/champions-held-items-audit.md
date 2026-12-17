# Pokémon Champions Held-Item Audit & Assault Vest Fix Report

**Date:** 2026-12-17  
**Target Regulation:** Pokémon Champions — Regulation M-D (and M-A through M-C)  
**Engine:** `@smogon/calc@0.12.0` (`Generations.get(0)`) + `src/connector/champions-calc.ts`  
**Machine-readable matrix:** [`champions-held-items-matrix.json`](./champions-held-items-matrix.json)

---

## 1. Root-Cause Analysis: Assault Vest (and Choice Band / Choice Specs)

### Architecture Trace
1. **MCP Input & Validation:** `calculate_damage` and `compare_speed` (`src/connector/tools.ts`) accept `attacker.item` / `defender.item` as free strings.
2. **Normalization:** `resolveSet()` (`src/connector/matchup.ts`) normalizes via `toId()` (lowercasing and stripping punctuation/whitespace) and looks up the item in `championsGeneration(calc).items` (`src/connector/champions-calc.ts`).
3. **Generation Wrapper:** `@smogon/calc@0.12.0` (released 2026-09-18) models Pokémon Champions through Regulation M-C (166 items). Regulation M-D (2026-12-02) added 12 items (`CALC_ITEM_ADDITIONS`: Assault Vest, Choice Band, Choice Specs, Weakness Policy, Adrenaline Orb, Flame Orb, Toxic Orb, Mirror Herb, Heatranite, Latiasite, Latiosite, Tatsugirinite), which `championsGeneration()` resolves via fallback to `gen9.items`.
4. **Calculation Engine Discrepancy:** `calc.calculate(gen, ...)` dispatches `gen.num === 0` to `calculateChampions()` in `@smogon/calc/dist/mechanics/champions.js`. Because Assault Vest, Choice Band, and Choice Specs were banned prior to Regulation M-D, upstream `@smogon/calc@0.12.0` omitted them completely from:
   - `calculateDfModsChampions()` (omits Assault Vest's `6144/4096` Special Defense modifier)
   - `calculateAtModsChampions()` (omits Choice Band's `6144/4096` Attack modifier and Choice Specs's `6144/4096` Special Attack modifier)
5. **Previous Workaround:** `src/connector/champions-calc.ts` listed `assaultvest`, `choiceband`, and `choicespecs` in `CALC_UNAPPLIED_ITEMS`, causing `resolveSet()` to emit a warning in `assumptions` while still returning unboosted damage rolls.
6. **Additional Engine Bug Found (`compare_speed`):** `compareSpeed()`, `checkTeamThreats()`, `findCounters()`, and `planMatchup()` called `@smogon/calc`'s internal `getFinalSpeed()` directly without running `checkItem()`, so `Klutz` failed to suppress `Choice Scarf` and `Iron Ball` in Speed calculations.

### Implemented Fixes
- **Champions Mechanics Wrapper (`src/connector/champions-calc.ts`):** Added `calculateChampionsDamage()`, which probes upstream `calculateDfModsChampions` / `calculateAtModsChampions` once (preventing double-application on future `@smogon/calc` upgrades) and injects:
  - **Assault Vest:** `6144` (1.5×) in `dfMods` when `!hitsPhysical && defender.hasItem("Assault Vest")`. Applies after stat stages and Sandstorm Rock SpD boost using Champions `chainMods` + `pokeRound` + `OF16`; leaves physical moves and `Psyshock`/`Psystrike`/`Secret Sword` untouched; preserved on critical hits and `Unaware`; suppressed by `Klutz` and `Magic Room`; preserves raw displayed stats and actual stat stages.
  - **Choice Band:** `6144` (1.5×) in `atMods` when `attacker.hasItem("Choice Band") && move.category === "Physical" && !move.named("Body Press")`.
  - **Choice Specs:** `6144` (1.5×) in `atMods` when `attacker.hasItem("Choice Specs") && move.category === "Special"`.
  - Emptied `CALC_UNAPPLIED_ITEMS` so no stale unsupported warning is emitted.
- **Klutz Speed Suppression (`src/connector/matchup.ts`):** Wrapped `getFinalSpeed()` inside `loadCalc()` to run `checkItem()` on a clone when `pokemon.hasAbility("Klutz") && pokemon.item`.
- **Metronome Explicit State (`src/connector/tools.ts`, `src/connector/matchup.ts`):** Added optional backward-compatible `field.metronomeCount` (1–6) so consecutive-use boosts (+20% per use, up to 2.0×) can be modeled explicitly without breaking KO probability calculations.
- **Structured Transparency (`src/connector/item-effects.ts`, `src/connector/matchup.ts`, `src/connector/tools.ts`):** Added backward-compatible optional fields `appliedEffects`, `unsupportedEffects`, `calculationWarnings`, and `knockOut.includesRecovery` / `knockOut.includesSurvival` to `calculate_damage` and `compare_speed` outputs, plus Markdown `Warnings:` lines when applicable.

---

## 2. Pokémon Champions vs. Mainline Gen 9 Discrepancies

- **Curated Item Pool (178 legal items in Reg M-D):** Many mainline Gen 9 competitive staples are **not in Pokémon Champions** (Reg M-A through M-D) and are intentionally rejected as unknown items: `Eviolite`, `Black Sludge`, `Punching Glove`, `Throat Spray`, `Booster Energy`, `Room Service`, `Absorb Bulb`, `Cell Battery`, `Lagging Tail`, `Pinch Berries`, `Heavy-Duty Boots`, `Covert Cloak`, `Clear Amulet`, `Safety Goggles`, `Loaded Dice`, and `Soul Dew`.
- **Stat Point System:** Level 50 stats use Champions Stat Points (`HP = base + SP + 75`; other stats `floor((base + SP + 20) * nature)`, max 32 SP per stat, 66 total) rather than Gen 9 IVs/EVs.
- **Mega Evolution Rules:** 85 Mega Stones are legal in Reg M-D (including M-D additions `Heatranite`, `Latiasite`, `Latiosite`, `Tatsugirinite`). Matching Mega Stones cannot be knocked off (no 1.5× Knock Off boost) and cannot be flung (0 BP). Multiple Mega Stones per team are permitted under M-B..M-D.
- **Damage Formula Parity:** For all legal items tested (Assault Vest, Choice Band, Choice Specs, Life Orb, Expert Belt, type-boosting items, type-resist berries, Terrain Seeds, Air Balloon, Iron Ball, Light Ball, Leftovers), Champions uses the same `4096`-scaled fixed-point modifier chaining (`chainMods`) and round-half-down (`pokeRound`) integer arithmetic as Gen 9.

---

## 3. Before / After Representative Regulation M-D Matchups

### A. Primarina Moonblast vs. Assault Vest Scrafty (Regression Fixture)
- **Attacker:** Primarina (L50, Modest, Liquid Voice, 21 HP / 24 Def / 5 SpA / 16 Spe, no item; SpA = 166)
- **Defender:** Scrafty (L50, Adamant, Intimidate, 3 HP / 32 Atk / 31 Spe, Assault Vest; HP = 143, SpD = 135)
- **Move:** Moonblast (95 BP Fairy Special, 4× super-effective, STAB)

| Condition | Before (Broken) | After (Fixed & Hand-Verified) | All 16 Rolls (Fixed) | KO Impact |
| --- | --- | --- | --- | --- |
| No Aurora Veil | 268–316 HP (187.41–220.98%) | **180–216 HP (125.87–151.05%)** | `180, 180, 184, 184, 192, 192, 192, 196, 196, 196, 204, 204, 204, 208, 208, 216` | Guaranteed OHKO (16/16) |
| With Aurora Veil (Doubles) | 179–211 HP (125.17–147.55%, guaranteed OHKO) | **120–144 HP (83.92–100.7%)** | `120, 120, 123, 123, 128, 128, 128, 131, 131, 131, 136, 136, 136, 139, 139, 144` | **6.25% OHKO (1/16)** — Scrafty survives 15/16 rolls |
| Negative Control (No Item, No Veil) | 268–316 HP | 268–316 HP | Unchanged | Guaranteed OHKO |
| Negative Control (No Item, Veil) | 179–211 HP | 179–211 HP | Unchanged | Guaranteed OHKO |

### B. Choice Specs Heatran Magma Storm vs. Leftovers Dondozo
- **Attacker:** Heatran (L50, Modest, 32 SpA, Flash Fire, Choice Specs)
- **Defender:** Dondozo (L50, Hardy, 0 SP, Unaware, Leftovers)
- **Before:** 66–78 HP (29.33–34.67%, Choice Specs omitted with warning)
- **After:** **99–117 HP (44–52%)**, guaranteed 2HKO after Leftovers recovery and trapping damage

### C. Choice Band Garchomp Dragon Claw vs. Impish Dondozo
- **Attacker:** Garchomp (L50, Jolly, 32 Atk, Rough Skin, Choice Band; Atk = 182)
- **Defender:** Dondozo (L50, Impish, 32 HP / 32 Def, Unaware, no item; HP = 257, Def = 183)
- **Before:** 42–51 HP (16.34–19.84%, Choice Band omitted with warning)
- **After:** **63–75 HP (24.51–29.18%)**, exact match to independent formula (`atMods: [6144]`)

### D. Klutz Lopunny Holding Choice Scarf (`compare_speed`)
- **Set:** Lopunny (L50, Jolly, 32 Spe, Klutz, Choice Scarf; raw Spe = 172)
- **Before:** 258 Speed (Choice Scarf erroneously applied despite Klutz)
- **After:** **172 Speed** (Choice Scarf suppressed; warning emitted in `calculationWarnings`)

---

## 4. Summary Table of Legal Held Items

*Prevalence note: Aggregate Regulation M-D Smogon/tournament usage is not yet bundled in the repository. Prevalence column reports Regulation M-C Limitless top-cut tournament item share (132 tournaments, 6,336 Pokémon slots) where available, and marks Regulation M-D additions explicitly.*

| Item | M-D prevalence | Effect | Previous support | Current support | Test coverage | Remaining limitations |
| --- | --- | --- | --- | --- | --- | --- |
| **Assault Vest** | New in M-D (no bundled M-D dump) | 1.5× SpD (6144/4096 in `dfMods`); blocks status moves | Unsupported | **Fully supported** | `held-items.test.ts` (16 rolls, stages -6..+6, crit, Unaware, Sand, Veil, Psyshock, Klutz) | Status-move restriction not enforced in single-hit calc |
| **Choice Band** | New in M-D (no bundled M-D dump) | 1.5× Atk (6144/4096 in `atMods`) on physical Atk moves | Unsupported | **Fully supported** | `held-items.test.ts` (physical, special, Body Press controls) | Move-lock outside single-hit scope |
| **Choice Specs** | New in M-D (no bundled M-D dump) | 1.5× SpA (6144/4096 in `atMods`) on special moves | Unsupported | **Fully supported** | `held-items.test.ts`, `regulation-md.test.ts` | Move-lock outside single-hit scope |
| **Focus Sash** | 10.62% (M-C #1) | Survives lethal single hit from 100% HP at 1 HP | Unsupported | **Outside single-hit scope (warned)** | `held-items.test.ts` | Survival not baked into KO probability (`includesSurvival: false`, warning emitted) |
| **Life Orb** | 10.07% (M-C #2) | ~1.3× (5324/4096) final damage; 10% attacker recoil | Partially supported | **Partially supported** | `held-items.test.ts` | Attacker recoil excluded (surfaced in `unsupportedEffects`) |
| **Sitrus Berry** | 9.28% (M-C #3) | One-time 25% max HP heal at ≤50% HP (50% Ripen) | Unsupported | **Unsupported (warned)** | `held-items.test.ts` | One-time threshold heal excluded from KO chance (warning emitted) |
| **Leftovers** | 5.81% (M-C #4) | 1/16 max HP end-of-turn recovery | Fully supported | **Fully supported** | `held-items.test.ts` | None (`includesRecovery: true` reported) |
| **Type-Boosting Items (18)** | 11.79% combined M-C (Miracle Seed 5.76%, Fairy Feather 1.88%, Mystic Water 0.96%, Charcoal 0.82%, etc.) | 1.2× (4915/4096) BP for matching move type | Fully supported | **Fully supported** | `held-items.test.ts` | None |
| **Choice Scarf** | 4.25% (M-C #6) | 1.5× Speed (6144/4096) | Partially supported | **Fully supported** | `matchup.test.ts`, `held-items.test.ts` | Klutz suppression fixed; move-lock outside single-hit scope |
| **Type-Resist Berries (18)** | 6.6%+ combined M-C (Chople 2.38%, Colbur 1.31%, Occa 0.73%, Shuca, etc.) | 0.5× (0.25× Ripen) matching SE hit (or Normal for Chilan); blocked by Unnerve | Partially supported | **Partially supported** | `held-items.test.ts` | Multi-turn KO chance assumes berry repeats each turn (warning emitted for hits ≥ 2) |
| **Terrain Seeds (4)** | 4.94% combined M-C (Grassy 2.67%, Psychic 1.70%, Electric 0.57%, Misty) | Consumed on matching terrain for +1 Def / +1 SpD | Fully supported | **Fully supported** | `held-items.test.ts` | Auto-applies on matching `field.terrain`; avoid double-passing +1 in `boosts` |
| **White Herb** | 2.68% (M-C #9) | Restores lowered stats once | Partially supported | **Partially supported** | Engine `checkMultihitBoost` | Single-hit Intimidate cancellation requires explicit `boosts` |
| **Rocky Helmet** | 2.45% (M-C #12) | 1/6 attacker max HP on contact | Unsupported | **Outside single-hit scope (warned)** | `held-items.test.ts` | Attacker contact chip excluded (surfaced in `unsupportedEffects`) |
| **Mega Stones (85)** | ~28% combined M-C; +4 new in M-D | Enables Mega Evolution; Knock Off & Fling immune | Fully supported | **Fully supported** | `matchup.test.ts`, `regulation-md.test.ts`, `held-items.test.ts` | Caller must name Mega form directly (pre-Mega warning emitted) |
| **Expert Belt** | <0.5% M-C | 1.2× (4915/4096) super-effective damage | Fully supported | **Fully supported** | `held-items.test.ts` | None |
| **Muscle Band / Wise Glasses** | <0.5% M-C | ~1.1× (4505/4096) physical / special BP | Fully supported | **Fully supported** | `held-items.test.ts` | None |
| **Normal Gem** | <0.5% M-C | 1.3× (5325/4096) Normal BP (one-time) | Partially supported | **Partially supported** | `held-items.test.ts` | Multi-turn KO chance repeats boost (warning emitted for hits ≥ 2) |
| **Light Ball** | <0.5% M-C | 2.0× Atk & SpA for Pikachu | Fully supported | **Fully supported** | `held-items.test.ts` | None |
| **Metronome** | <0.5% M-C | +20% per consecutive use (up to 2.0×) | Unsupported | **Supported via explicit state** | `held-items.test.ts` | Defaults to 1st use (1.0×); pass `field.metronomeCount` (2–6) |
| **Air Balloon** | <0.5% M-C | Ground immunity & ungrounded | Fully supported | **Fully supported** | `held-items.test.ts` | Popping after taking damage outside single-hit scope |
| **Iron Ball** | <0.5% M-C | 0.5× Speed; grounds Flying/Levitate; 130 BP Fling | Partially supported | **Fully supported** | `held-items.test.ts` | Klutz suppression fixed |
| **Binding Band** | <0.5% M-C | 1/6 max HP trapping damage | Fully supported | **Fully supported** | Engine `getEndOfTurn` | None |
| **Weakness Policy / Adrenaline Orb / Mirror Herb** | New in M-D | Triggered stat boosts | Supported via explicit state | **Supported via explicit state (warned)** | `held-items.test.ts` | Does not auto-boost; caller passes `boosts` (warning emitted when omitted) |
| **Flame Orb** | New in M-D | End-of-turn Burn | Supported via explicit state | **Supported via explicit state (warned)** | `item-effects.ts` | Caller passes `status: "burn"` (warning emitted when omitted) |
| **Toxic Orb** | New in M-D | End-of-turn Badly Poisoned | Unsupported | **Unsupported (warned)** | `item-effects.ts` | `setInput.status` currently accepts only `"burn"` and `"paralysis"` |
| **Focus Band / Quick Claw / Scope Lens / Leek** | <0.5% M-C | Probabilistic survival / priority / crit rate | Unsupported / Explicit state | **Outside scope / Explicit state (warned)** | `held-items.test.ts` | Excluded from deterministic rolls/order; warnings emitted |
| **Status Berries, Herbs, Duration Rocks, Switching, Accuracy/Flinch (25)** | Light Clay 1.44%, Eject Button 0.63%, others <0.5% | Turn duration, status cure, switching, accuracy/flinch | Outside single-hit scope | **Outside single-hit scope** | Catalog | Intentionally outside single-hit calculation |
| **Mainline Gen 9 Items Not in Champions (16)** | N/A | Eviolite, Black Sludge, Punching Glove, Throat Spray, Booster Energy, Room Service, Pinch Berries, etc. | Not applicable | **Not applicable to supported regulations** | `regulation-md.test.ts` | Not legal in Champions Reg M-A..M-D |

Full 178-item + 16-reference-item inventory is in [`champions-held-items-matrix.json`](./champions-held-items-matrix.json).

---

## 5. Prioritized Remaining Limitations

1. **Sitrus Berry one-time threshold healing in multi-hit KO probabilities (High usage: 9.28% M-C):** `@smogon/calc`'s `getKOChance()` only models per-turn `eot` recovery (Leftovers/Grassy Terrain), not a one-time 25% heal triggered at ≤50% HP. Currently warned explicitly in `unsupportedEffects` and `calculationWarnings`.
2. **Toxic status input (`Toxic Orb`, `Poison Heal`, `Guts`, `Facade`, `Venoshock`, `Merciless`):** `setInput.status` currently accepts only `"burn" | "paralysis"`. Adding `"poison" | "toxic"` is a small, backward-compatible follow-up.
3. **One-time consumable repeat in multi-turn KO probabilities (Type-Resist Berries, Normal Gem):** `@smogon/calc` convolves the single-hit damage roll array across turns, which implicitly re-applies a consumed berry/gem on turns 2+. Currently warned explicitly whenever a resist berry or Normal Gem triggers on a 2HKO+.
4. **Regulation M-D abilities omitted by `@smogon/calc@0.12.0` (`Dragon's Maw`, `Transistor`, `Slow Start`, `Battle Bond`):** Still tracked in `CALC_UNAPPLIED_ABILITIES` and surfaced in `assumptions`; outside this held-item audit's scope.

---

## 6. Unresolved Mechanics

- **Pokémon Champions Regulation M-D aggregate item usage percentages:** No local M-D usage snapshot is bundled yet (Smogon's first M-D monthly dump publishes after December 2026). All prevalence numbers above are explicitly labeled as Regulation M-C Limitless top-cut shares, with Regulation M-D additions marked as new.
- **No unresolved held-item damage-formula discrepancies** were found for legal Champions Regulation M-D items; all direct modifiers match Gen 9 `4096`-scaled fixed-point arithmetic and `pokeRound` rounding.
