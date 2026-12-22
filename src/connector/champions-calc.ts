/**
 * The calculator's Pokémon Champions data, extended with what later
 * regulations added before `@smogon/calc` ships it.
 *
 * `@smogon/calc` 0.12.0 (the newest release, 2026-09-18) models the game
 * through Regulation M-C. Regulation M-D (2026-12-02) added Pokémon, items and
 * Mega Evolutions its Champions data lacks, so every calculation naming one
 * failed as an unknown name. This wraps the Champions generation so those
 * entries fall back to the calculator's Gen 9 data, which has them with the
 * same base stats, types and move data the game uses unless a balance update
 * changed them. Everything else still comes from the Champions data, and a
 * name outside these lists stays unknown.
 *
 * Remove an entry once the calculator's Champions data has it; a test fails
 * when one becomes redundant.
 */
import { getFullLearnset, getPokemon, toID } from "../data-loader.js";

type Calc = any;

/** Pokémon and Mega Evolutions Regulation M-D added. */
export const CALC_SPECIES_ADDITIONS: readonly string[] = [
    "Grumpig",
    "Flygon",
    "Zangoose",
    "Seviper",
    "Kecleon",
    "Regirock",
    "Regice",
    "Registeel",
    "Latias",
    "Latias-Mega",
    "Latios",
    "Latios-Mega",
    "Porygon-Z",
    "Heatran",
    "Heatran-Mega",
    "Regigigas",
    "Cryogonal",
    "Cobalion",
    "Terrakion",
    "Virizion",
    "Greninja-Bond",
    "Regieleki",
    "Regidrago",
    "Grafaiai",
    "Flamigo",
    "Dondozo",
    "Tatsugiri",
    "Tatsugiri-Droopy",
    "Tatsugiri-Stretchy",
    "Tatsugiri-Curly-Mega",
    "Tatsugiri-Droopy-Mega",
    "Tatsugiri-Stretchy-Mega",
];

/** Held items Regulation M-D added, including its new Mega Stones. */
export const CALC_ITEM_ADDITIONS: readonly string[] = [
    "Adrenaline Orb",
    "Assault Vest",
    "Choice Band",
    "Choice Specs",
    "Flame Orb",
    "Mirror Herb",
    "Toxic Orb",
    "Weakness Policy",
    "Heatranite",
    "Latiasite",
    "Latiosite",
    "Tatsugirinite",
];

/**
 * Where the calculator's Gen 9 data is wrong for Champions. Mega Heatran:
 * the calculator gives it Flash Fire, which makes it immune to Fire; Pokémon
 * Showdown has Water Compaction, and the 2 December 2026 balance notes say a
 * Flash Fire boost now survives Mega Evolution, i.e. the Mega loses Flash Fire.
 * Mega Tatsugiri: the calculator gives it Commander; in Champions it has
 * Special Order, which the calculator does not know (see `EXTRA_ABILITIES`).
 */
const SPECIAL_ORDER = { abilities: { 0: "Special Order" } };
const SPECIES_OVERRIDES: Readonly<Record<string, { abilities: Record<string, string> }>> = {
    heatranmega: { abilities: { 0: "Water Compaction" } },
    tatsugiricurlymega: SPECIAL_ORDER,
    tatsugiridroopymega: SPECIAL_ORDER,
    tatsugiristretchymega: SPECIAL_ORDER,
};

/** Champions abilities the calculator has no record of at all. */
const EXTRA_ABILITIES: Readonly<Record<string, { kind: "Ability"; id: string; name: string }>> = {
    specialorder: { kind: "Ability", id: "specialorder", name: "Special Order" },
};

/**
 * Abilities that raise a stat when the Pokémon enters battle, which the
 * calculator's Champions mechanics do not apply. A calculation applies the
 * boost unless the caller gave that stat's stage, and says so.
 */
export const CALC_ENTRY_BOOSTS: Readonly<
    Record<string, { stat: "atk" | "def" | "spa" | "spd" | "spe"; stages: number; label: string }>
> = {
    specialorder: { stat: "spa", stages: 1, label: "Special Attack" },
};

/**
 * Abilities of M-D's new Pokémon that change damage but that the calculator's
 * Champions mechanics do not apply. A result for a Pokémon with one says so.
 */
export const CALC_UNAPPLIED_ABILITIES: Readonly<Record<string, string>> = {
    battlebond: "+1 Attack, Special Attack and Speed after a knockout",
    costar: "copying its ally's stat changes on entry",
    download: "+1 Attack or Special Attack on entry",
    dragonsmaw: "1.5× Attack and Special Attack for Dragon moves",
    slowstart: "halved Attack for its first five turns",
    stormdrain: "immunity to Water moves",
    toxicboost: "1.5× Attack while poisoned",
    transistor: "1.3× Attack and Special Attack for Electric moves",
};

/**
 * Items new to Champions in Regulation M-D whose stat boost `@smogon/calc`
 * 0.12.0's Champions mechanics do not apply natively. Assault Vest, Choice
 * Band and Choice Specs are applied by `calculateChampionsDamage` below, so
 * none remain unapplied.
 */
export const CALC_UNAPPLIED_ITEMS: Readonly<Record<string, string>> = {};

interface UpstreamItemSupport {
    assaultVest: boolean;
    choiceBand: boolean;
    choiceSpecs: boolean;
}

const upstreamSupportCache = new WeakMap<object, UpstreamItemSupport>();

/**
 * Probe `@smogon/calc`'s own Champions modifier helpers once so that if a
 * future package upgrade implements Assault Vest, Choice Band or Choice Specs
 * natively, our wrapper never double-applies them.
 */
function probeUpstreamItemSupport(calc: Calc, championsMech: Calc, gen: Calc): UpstreamItemSupport {
    const existing = upstreamSupportCache.get(championsMech);
    if (existing) return existing;
    const field = new calc.Field({ gameType: "Doubles" });
    const dummyAttacker = new calc.Pokemon(gen, "Garchomp", { level: 50, item: "Choice Band" });
    const dummySpecAttacker = new calc.Pokemon(gen, "Primarina", {
        level: 50,
        item: "Choice Specs",
    });
    const dummyDefender = new calc.Pokemon(gen, "Scrafty", { level: 50, item: "Assault Vest" });
    const physMove = new calc.Move(gen, "Earthquake");
    const specMove = new calc.Move(gen, "Moonblast");

    const dfMods: number[] = championsMech.calculateDfModsChampions(
        gen,
        dummySpecAttacker,
        dummyDefender,
        specMove,
        field,
        {},
        false,
        false,
    );
    const bandMods: number[] = championsMech.calculateAtModsChampions(
        gen,
        dummyAttacker,
        dummyDefender,
        physMove,
        field,
        {},
    );
    const specsMods: number[] = championsMech.calculateAtModsChampions(
        gen,
        dummySpecAttacker,
        dummyDefender,
        specMove,
        field,
        {},
    );
    const support: UpstreamItemSupport = {
        assaultVest: dfMods.includes(6144),
        choiceBand: bandMods.includes(6144),
        choiceSpecs: specsMods.includes(6144),
    };
    upstreamSupportCache.set(championsMech, support);
    return support;
}

const MOLD_BREAKER_IGNORED_ABILITIES = [
    "Aura Guard",
    "Armor Tail",
    "Aroma Veil",
    "Battle Armor",
    "Big Pecks",
    "Bulletproof",
    "Clear Body",
    "Contrary",
    "Damp",
    "Disguise",
    "Dry Skin",
    "Earth Eater",
    "Eelevate",
    "Filter",
    "Flash Fire",
    "Flower Veil",
    "Fluffy",
    "Friend Guard",
    "Fur Coat",
    "Grass Pelt",
    "Guard Dog",
    "Heatproof",
    "Heavy Metal",
    "Hyper Cutter",
    "Illuminate",
    "Immunity",
    "Inner Focus",
    "Insomnia",
    "Keen Eye",
    "Leaf Guard",
    "Levitate",
    "Light Metal",
    "Lightning Rod",
    "Limber",
    "Magic Bounce",
    "Magma Armor",
    "Marvel Scale",
    "Mirror Armor",
    "Motor Drive",
    "Multiscale",
    "Oblivious",
    "Overcoat",
    "Own Tempo",
    "Punk Rock",
    "Purifying Salt",
    "Queenly Majesty",
    "Sand Veil",
    "Sap Sipper",
    "Shell Armor",
    "Shield Dust",
    "Snow Cloak",
    "Solid Rock",
    "Soundproof",
    "Sticky Hold",
    "Storm Drain",
    "Sturdy",
    "Sweet Veil",
    "Tangled Feet",
    "Telepathy",
    "Thermal Exchange",
    "Thick Fat",
    "Unaware",
    "Vital Spirit",
    "Volt Absorb",
    "Water Absorb",
    "Water Bubble",
    "Water Veil",
    "White Smoke",
];

function calculateAttackWithMDItems(
    gen: Calc,
    championsMech: Calc,
    mechUtil: Calc,
    support: UpstreamItemSupport,
    attacker: Calc,
    defender: Calc,
    move: Calc,
    field: Calc,
    desc: Record<string, unknown>,
    isCritical: boolean,
): number {
    const attackSource = move.named("Foul Play") ? defender : attacker;
    const attackStat = move.named("Body Press")
        ? field.isWonderRoom
            ? "spd"
            : "def"
        : move.category === "Special"
          ? "spa"
          : "atk";
    desc.attackEVs = move.named("Foul Play")
        ? mechUtil.getStatDescriptionText(
              gen,
              attackSource,
              attackStat,
              field.defenderSide.isPowerTrick,
          )
        : mechUtil.getStatDescriptionText(
              gen,
              attackSource,
              attackStat,
              field.attackerSide.isPowerTrick,
              field.isWonderRoom,
          );
    if (field.attackerSide.isPowerTrick) {
        if (
            (move.category === "Physical" && !move.named("Foul Play")) ||
            move.named("Body Press")
        ) {
            desc.isPowerTrickAttacker = true;
        }
    }
    let attack: number;
    const boosts = attackSource.boosts[attackStat];
    if (boosts === 0 || (isCritical && boosts < 0)) {
        attack = attackSource.rawStats[attackStat];
    } else if (defender.hasAbility("Unaware")) {
        attack = attackSource.rawStats[attackStat];
        desc.defenderAbility = defender.ability;
    } else {
        attack = mechUtil.getModifiedStat(attackSource.rawStats[attackStat], boosts);
        desc.attackBoost = boosts;
    }
    if (attacker.hasAbility("Hustle") && move.category === "Physical") {
        attack = mechUtil.pokeRound((attack * 3) / 2);
        desc.attackerAbility = attacker.ability;
    }
    const atMods: number[] = championsMech.calculateAtModsChampions(
        gen,
        attacker,
        defender,
        move,
        field,
        desc,
    );
    if (
        !support.choiceBand &&
        attacker.hasItem("Choice Band") &&
        move.category === "Physical" &&
        !move.named("Body Press")
    ) {
        atMods.push(6144);
        desc.attackerItem = attacker.item;
    } else if (
        !support.choiceSpecs &&
        attacker.hasItem("Choice Specs") &&
        move.category === "Special"
    ) {
        atMods.push(6144);
        desc.attackerItem = attacker.item;
    }
    return mechUtil.OF16(
        Math.max(1, mechUtil.pokeRound((attack * mechUtil.chainMods(atMods, 410, 131072)) / 4096)),
    );
}

function calculateDefenseWithMDItems(
    gen: Calc,
    championsMech: Calc,
    mechUtil: Calc,
    support: UpstreamItemSupport,
    attacker: Calc,
    defender: Calc,
    move: Calc,
    field: Calc,
    desc: Record<string, unknown>,
    isCritical: boolean,
): number {
    const hitsPhysical = move.overrideDefensiveStat === "def" || move.category === "Physical";
    const defenseStat = hitsPhysical ? "def" : "spd";
    desc.defenseEVs = mechUtil.getStatDescriptionText(
        gen,
        defender,
        defenseStat,
        field.defenderSide.isPowerTrick,
        field.isWonderRoom,
    );
    if (field.defenderSide.isPowerTrick && field.isWonderRoom !== hitsPhysical) {
        desc.isPowerTrickDefender = true;
    }
    let defense: number;
    const boosts = defender.boosts[defenseStat];
    if (boosts === 0 || (isCritical && boosts > 0) || move.ignoreDefensive) {
        defense = defender.rawStats[defenseStat];
    } else if (attacker.hasAbility("Unaware")) {
        defense = defender.rawStats[defenseStat];
        desc.attackerAbility = attacker.ability;
    } else {
        defense = mechUtil.getModifiedStat(defender.rawStats[defenseStat], boosts);
        desc.defenseBoost = boosts;
    }
    if (!attacker.hasAbility("Mega Sol")) {
        if (field.hasWeather("Sand") && defender.hasType("Rock") && !hitsPhysical) {
            defense = mechUtil.pokeRound((defense * 3) / 2);
            desc.weather = field.weather;
        }
        if (field.hasWeather("Snow") && defender.hasType("Ice") && hitsPhysical) {
            defense = mechUtil.pokeRound((defense * 3) / 2);
            desc.weather = field.weather;
        }
    }
    const dfMods: number[] = championsMech.calculateDfModsChampions(
        gen,
        attacker,
        defender,
        move,
        field,
        desc,
        isCritical,
        hitsPhysical,
    );
    if (!support.assaultVest && !hitsPhysical && defender.hasItem("Assault Vest")) {
        dfMods.push(6144);
        desc.defenderItem = defender.item;
    }
    return mechUtil.OF16(
        Math.max(1, mechUtil.pokeRound((defense * mechUtil.chainMods(dfMods, 410, 131072)) / 4096)),
    );
}

function calculateBaseDamageChampionsLocal(
    mechUtil: Calc,
    attacker: Calc,
    basePower: number,
    attack: number,
    defense: number,
    move: Calc,
    field: Calc,
    desc: Record<string, unknown>,
    isCritical: boolean,
): number {
    let baseDamage: number = mechUtil.getBaseDamage(attacker.level, basePower, attack, defense);
    const isSpread =
        field.gameType !== "Singles" && ["allAdjacent", "allAdjacentFoes"].includes(move.target);
    if (isSpread) {
        baseDamage = mechUtil.pokeRound(mechUtil.OF32(baseDamage * 3072) / 4096);
    }
    if (attacker.hasAbility("Parental Bond (Child)")) {
        baseDamage = mechUtil.pokeRound(mechUtil.OF32(baseDamage * 1024) / 4096);
    }
    const isMegaSol = attacker.hasAbility("Mega Sol");
    if (
        ((field.hasWeather("Sun") || isMegaSol) && move.hasType("Fire")) ||
        (field.hasWeather("Rain") && !isMegaSol && move.hasType("Water"))
    ) {
        baseDamage = mechUtil.pokeRound(mechUtil.OF32(baseDamage * 6144) / 4096);
        if (isMegaSol) desc.attackerAbility = attacker.ability;
        else desc.weather = field.weather;
    } else if (
        ((field.hasWeather("Sun") || isMegaSol) && move.hasType("Water")) ||
        (field.hasWeather("Rain") && move.hasType("Fire"))
    ) {
        baseDamage = mechUtil.pokeRound(mechUtil.OF32(baseDamage * 2048) / 4096);
        if (isMegaSol) desc.attackerAbility = attacker.ability;
        else desc.weather = field.weather;
    }
    if (isCritical) {
        baseDamage = Math.floor(mechUtil.OF32(baseDamage * 1.5));
        desc.isCritical = isCritical;
    }
    return baseDamage;
}

/**
 * Run a Pokémon Champions damage calculation, injecting Regulation M-D's
 * direct stat-modifying held items (Assault Vest, Choice Band, Choice Specs)
 * at their exact `dfMods` / `atMods` stage when `@smogon/calc` omits them.
 */
export function calculateChampionsDamage(
    calc: Calc,
    championsMech: Calc,
    mechUtil: Calc,
    gen: Calc,
    attackerInput: Calc,
    defenderInput: Calc,
    moveInput: Calc,
    fieldInput: Calc,
): Calc {
    const support = probeUpstreamItemSupport(calc, championsMech, gen);
    const needsPatch =
        (!support.assaultVest && defenderInput.hasItem("Assault Vest")) ||
        (!support.choiceBand && attackerInput.hasItem("Choice Band")) ||
        (!support.choiceSpecs && attackerInput.hasItem("Choice Specs"));
    if (!needsPatch) {
        return calc.calculate(gen, attackerInput, defenderInput, moveInput, fieldInput);
    }

    const attacker = attackerInput.clone();
    const defender = defenderInput.clone();
    const move = moveInput.clone();
    const field = fieldInput ? fieldInput.clone() : new calc.Field();

    mechUtil.checkAirLock(attacker, field);
    mechUtil.checkAirLock(defender, field);
    mechUtil.checkForecast(attacker, field.weather);
    mechUtil.checkForecast(defender, field.weather);
    mechUtil.checkItem(attacker, field.isMagicRoom);
    mechUtil.checkItem(defender, field.isMagicRoom);
    mechUtil.checkRawStatChanges(attacker, field.attackerSide.isPowerTrick, field.isWonderRoom);
    mechUtil.checkRawStatChanges(defender, field.defenderSide.isPowerTrick, field.isWonderRoom);
    mechUtil.checkSeedBoost(attacker, field);
    mechUtil.checkSeedBoost(defender, field);
    mechUtil.computeFinalStats(gen, attacker, defender, field, "def", "spd", "spe");
    mechUtil.checkIntimidate(gen, attacker, defender);
    mechUtil.checkIntimidate(gen, defender, attacker);
    if (move.named("Meteor Beam", "Electro Shot")) {
        attacker.boosts.spa += attacker.hasAbility("Contrary") ? -1 : 1;
        attacker.boosts.spa = Math.min(6, Math.max(-6, attacker.boosts.spa));
    }
    mechUtil.computeFinalStats(gen, attacker, defender, field, "atk", "spa");
    mechUtil.checkInfiltrator(attacker, field.defenderSide);
    mechUtil.checkInfiltrator(defender, field.attackerSide);

    const desc: Record<string, unknown> = {
        attackerName: attacker.name,
        moveName: move.name,
        defenderName: defender.name,
        isWonderRoom: field.isWonderRoom,
    };
    const result = new calc.Result(gen, attacker, defender, move, field, 0, desc);
    if (move.category === "Status") return result;

    if (
        move.named("Shell Side Arm") &&
        mechUtil.getShellSideArmCategory(attacker, defender, field.isWonderRoom) === "Physical"
    ) {
        move.category = "Physical";
        move.flags.contact = 1;
    }
    const breaksProtect =
        move.breaksProtect ||
        (attacker.hasAbility("Unseen Fist", "Piercing Drill") && move.flags.contact);
    if (field.defenderSide.isProtected && !breaksProtect) {
        desc.isProtected = true;
        return result;
    }
    if (move.name === "Pain Split") {
        const average = Math.floor((attacker.curHP() + defender.curHP()) / 2);
        result.damage = Math.max(0, defender.curHP() - average);
        return result;
    }

    const defenderAbilityIgnored = defender.hasAbility(...MOLD_BREAKER_IGNORED_ABILITIES);
    const attackerIgnoresAbility = attacker.hasAbility("Mold Breaker");
    if (defenderAbilityIgnored && attackerIgnoresAbility) {
        desc.attackerAbility = attacker.ability;
        defender.ability = "";
    }

    const isCritical =
        !defender.hasAbility("Shell Armor", "Battle Armor") &&
        (move.isCrit || (attacker.hasAbility("Merciless") && defender.hasStatus("psn", "tox"))) &&
        move.timesUsed === 1;

    let type: string = move.type;
    if (move.originalName === "Weather Ball") {
        const isMegaSol = attacker.hasAbility("Mega Sol");
        type =
            field.hasWeather("Sun", "Harsh Sunshine") || isMegaSol
                ? "Fire"
                : field.hasWeather("Rain", "Heavy Rain")
                  ? "Water"
                  : field.hasWeather("Sand")
                    ? "Rock"
                    : field.hasWeather("Hail", "Snow")
                      ? "Ice"
                      : "Normal";
        if (isMegaSol) desc.attackerAbility = attacker.ability;
        else desc.weather = field.weather;
        desc.moveType = type;
    } else if (move.originalName === "Terrain Pulse" && mechUtil.isGrounded(attacker, field)) {
        type = field.hasTerrain("Electric")
            ? "Electric"
            : field.hasTerrain("Grassy")
              ? "Grass"
              : field.hasTerrain("Misty")
                ? "Fairy"
                : field.hasTerrain("Psychic")
                  ? "Psychic"
                  : "Normal";
        desc.terrain = field.terrain;
        if (
            !(move.named("Nature Power") && attacker.hasAbility("Prankster")) &&
            (defender.types.includes("Dark") ||
                (field.hasTerrain("Psychic") && mechUtil.isGrounded(defender, field)))
        ) {
            desc.moveType = type;
        }
    } else if (move.named("Aura Wheel")) {
        if (attacker.named("Morpeko")) type = "Electric";
        else if (attacker.named("Morpeko-Hangry")) type = "Dark";
    } else if (move.named("Raging Bull")) {
        if (attacker.named("Tauros-Paldea-Combat")) type = "Fighting";
        else if (attacker.named("Tauros-Paldea-Blaze")) type = "Fire";
        else if (attacker.named("Tauros-Paldea-Aqua")) type = "Water";
        field.defenderSide.isReflect = false;
        field.defenderSide.isLightScreen = false;
        field.defenderSide.isAuroraVeil = false;
    } else if (move.named("Brick Break", "Psychic Fangs")) {
        field.defenderSide.isReflect = false;
        field.defenderSide.isLightScreen = false;
        field.defenderSide.isAuroraVeil = false;
    }

    if (attacker.hasAbility("Electromorphosis") && attacker.abilityOn) {
        field.attackerSide.isCharge = true;
    }

    let hasAteAbilityTypeChange = false;
    const noTypeChange = move.named("Weather Ball", "Terrain Pulse", "Struggle");
    if (!noTypeChange) {
        const normal = type === "Normal";
        const isAerilate = attacker.hasAbility("Aerilate") && normal;
        const isDragonize = !isAerilate && attacker.hasAbility("Dragonize") && normal;
        const isLiquidVoice =
            !isAerilate &&
            !isDragonize &&
            attacker.hasAbility("Liquid Voice") &&
            !!move.flags.sound;
        const isPixilate =
            !isAerilate &&
            !isDragonize &&
            !isLiquidVoice &&
            attacker.hasAbility("Pixilate") &&
            normal;
        const isRefrigerate =
            !isAerilate &&
            !isDragonize &&
            !isLiquidVoice &&
            !isPixilate &&
            attacker.hasAbility("Refrigerate") &&
            normal;
        if (isAerilate) type = "Flying";
        else if (isDragonize) type = "Dragon";
        else if (isLiquidVoice) type = "Water";
        else if (isPixilate) type = "Fairy";
        else if (isRefrigerate) type = "Ice";
        if (isAerilate || isDragonize || isPixilate || isRefrigerate) {
            desc.attackerAbility = attacker.ability;
            hasAteAbilityTypeChange = true;
        } else if (isLiquidVoice) {
            desc.attackerAbility = attacker.ability;
        }
    }
    move.type = type;

    const isGhostRevealed = attacker.hasAbility("Scrappy");
    const type1Effectiveness = mechUtil.getMoveEffectiveness(
        gen,
        move,
        defender.types[0],
        isGhostRevealed,
        field.isGravity,
        false,
    );
    const type2Effectiveness = defender.types[1]
        ? mechUtil.getMoveEffectiveness(
              gen,
              move,
              defender.types[1],
              isGhostRevealed,
              field.isGravity,
              false,
          )
        : 1;
    let typeEffectiveness = type1Effectiveness * type2Effectiveness;
    if (
        typeEffectiveness === 0 &&
        move.hasType("Ground") &&
        defender.hasItem("Iron Ball") &&
        !defender.hasAbility("Klutz")
    ) {
        typeEffectiveness = 1;
    }
    if (typeEffectiveness === 0) return result;

    if (
        (move.named("Steel Roller") && !field.terrain) ||
        (move.named("Poltergeist") && !defender.item)
    ) {
        return result;
    }
    if (
        (move.hasType("Grass") && defender.hasAbility("Sap Sipper")) ||
        (move.hasType("Fire") && defender.hasAbility("Flash Fire")) ||
        (move.hasType("Water") && defender.hasAbility("Dry Skin", "Water Absorb")) ||
        (move.hasType("Electric") &&
            defender.hasAbility("Lightning Rod", "Motor Drive", "Volt Absorb")) ||
        (move.hasType("Ground") &&
            !field.isGravity &&
            defender.hasAbility("Levitate", "Eelevate")) ||
        (move.flags.bullet && defender.hasAbility("Bulletproof")) ||
        (move.flags.sound && !move.named("Clangorous Soul") && defender.hasAbility("Soundproof")) ||
        (move.priority > 0 && defender.hasAbility("Queenly Majesty", "Armor Tail")) ||
        (move.hasType("Ground") && defender.hasAbility("Earth Eater"))
    ) {
        desc.defenderAbility = defender.ability;
        return result;
    }
    if (move.hasType("Ground") && !field.isGravity && defender.hasItem("Air Balloon")) {
        desc.defenderItem = defender.item;
        return result;
    }
    if (move.priority > 0 && field.hasTerrain("Psychic") && mechUtil.isGrounded(defender, field)) {
        desc.terrain = field.terrain;
        return result;
    }

    desc.HPEVs = mechUtil.getStatDescriptionText(gen, defender, "hp");
    const fixedDamage = mechUtil.handleFixedDamageMoves(attacker, move);
    if (fixedDamage) {
        if (attacker.hasAbility("Parental Bond")) {
            result.damage = [fixedDamage, fixedDamage];
            desc.attackerAbility = attacker.ability;
        } else {
            result.damage = fixedDamage;
        }
        return result;
    }
    if (move.named("Final Gambit")) {
        result.damage = attacker.curHP();
        return result;
    }
    if (move.hits > 1) desc.hits = move.hits;

    const basePower = championsMech.calculateBasePowerChampions(
        gen,
        attacker,
        defender,
        move,
        field,
        hasAteAbilityTypeChange,
        desc,
    );
    if (basePower === 0) return result;

    const attack = calculateAttackWithMDItems(
        gen,
        championsMech,
        mechUtil,
        support,
        attacker,
        defender,
        move,
        field,
        desc,
        isCritical,
    );
    const defense = calculateDefenseWithMDItems(
        gen,
        championsMech,
        mechUtil,
        support,
        attacker,
        defender,
        move,
        field,
        desc,
        isCritical,
    );
    const baseDamage = calculateBaseDamageChampionsLocal(
        mechUtil,
        attacker,
        basePower,
        attack,
        defense,
        move,
        field,
        desc,
        isCritical,
    );
    if (
        attacker.hasAbility("Gale Wings") &&
        move.hasType("Flying") &&
        attacker.curHP() === attacker.maxHP()
    ) {
        move.priority = 1;
        desc.attackerAbility = attacker.ability;
    }

    let stabMod = mechUtil.getStabMod(attacker, move, desc);
    const applyBurn =
        attacker.hasStatus("brn") &&
        move.category === "Physical" &&
        !attacker.hasAbility("Guts") &&
        !move.named("Facade");
    desc.isBurned = applyBurn;

    const finalMods = championsMech.calculateFinalModsChampions(
        gen,
        attacker,
        defender,
        move,
        field,
        desc,
        isCritical,
        typeEffectiveness,
    );
    let protect = false;
    if (
        field.defenderSide.isProtected &&
        attacker.hasAbility("Unseen Fist", "Piercing Drill") &&
        move.flags.contact
    ) {
        protect = true;
        desc.isProtected = true;
    }
    const finalMod = mechUtil.chainMods(finalMods, 41, 131072);
    const isSpread =
        field.gameType !== "Singles" && ["allAdjacent", "allAdjacentFoes"].includes(move.target);

    let childDamage: number[] | undefined;
    if (attacker.hasAbility("Parental Bond") && move.hits === 1 && !isSpread) {
        const child = attacker.clone();
        child.ability = "Parental Bond (Child)";
        mechUtil.checkMultihitBoost(gen, child, defender, move, field, desc);
        childDamage = calculateChampionsDamage(
            calc,
            championsMech,
            mechUtil,
            gen,
            child,
            defender,
            move,
            field,
        ).damage;
        desc.attackerAbility = attacker.ability;
    }

    const damage: number[] = [];
    for (let i = 0; i < 16; i++) {
        damage[i] = mechUtil.getFinalDamage(
            baseDamage,
            i,
            typeEffectiveness,
            applyBurn,
            stabMod,
            finalMod,
            protect,
        );
    }
    result.damage = childDamage ? [damage, childDamage] : damage;

    if (move.timesUsed > 1 || move.hits > 1) {
        const origDefBoost = desc.defenseBoost;
        const origAtkBoost = desc.attackBoost;
        let numAttacks = 1;
        if (move.timesUsed > 1) {
            desc.moveTurns = `over ${move.timesUsed} turns`;
            numAttacks = move.timesUsed;
        } else {
            numAttacks = move.hits;
        }
        let usedItems = [false, false];
        const damageMatrix = [damage];
        for (let times = 1; times < numAttacks; times++) {
            usedItems = mechUtil.checkMultihitBoost(
                gen,
                attacker,
                defender,
                move,
                field,
                desc,
                usedItems[0],
                usedItems[1],
            );
            const newAttack = calculateAttackWithMDItems(
                gen,
                championsMech,
                mechUtil,
                support,
                attacker,
                defender,
                move,
                field,
                desc,
                isCritical,
            );
            const newDefense = calculateDefenseWithMDItems(
                gen,
                championsMech,
                mechUtil,
                support,
                attacker,
                defender,
                move,
                field,
                desc,
                isCritical,
            );
            hasAteAbilityTypeChange =
                hasAteAbilityTypeChange &&
                attacker.hasAbility("Aerilate", "Dragonize", "Pixilate", "Refrigerate");
            if (move.timesUsed > 1) {
                stabMod = mechUtil.getStabMod(attacker, move, desc);
            }
            const newBasePower = championsMech.calculateBasePowerChampions(
                gen,
                attacker,
                defender,
                move,
                field,
                hasAteAbilityTypeChange,
                desc,
                times + 1,
            );
            const newBaseDamage = calculateBaseDamageChampionsLocal(
                mechUtil,
                attacker,
                newBasePower,
                newAttack,
                newDefense,
                move,
                field,
                desc,
                isCritical,
            );
            const newFinalMods = championsMech.calculateFinalModsChampions(
                gen,
                attacker,
                defender,
                move,
                field,
                desc,
                isCritical,
                typeEffectiveness,
                times,
            );
            const newFinalMod = mechUtil.chainMods(newFinalMods, 41, 131072);
            const damageArray: number[] = [];
            for (let i = 0; i < 16; i++) {
                damageArray[i] = mechUtil.getFinalDamage(
                    newBaseDamage,
                    i,
                    typeEffectiveness,
                    applyBurn,
                    stabMod,
                    newFinalMod,
                    protect,
                );
            }
            damageMatrix[times] = damageArray;
        }
        result.damage = damageMatrix;
        desc.defenseBoost = origDefBoost;
        desc.attackBoost = origAtkBoost;
    }
    return result;
}

let cached: { calc: Calc; generation: Calc } | null = null;

/** A species table with `SPECIES_OVERRIDES` applied, leaving the calculator's records untouched. */
function withOverrides(table: Calc): Calc {
    return {
        get(id: string) {
            const data = table.get(id);
            const override = SPECIES_OVERRIDES[id];
            if (!data || !override) return data;
            return Object.assign(Object.create(Object.getPrototypeOf(data)), data, override);
        },
    };
}

/**
 * The Champions generation (`Generations.get(0)`) with the additions above.
 * Abilities and moves fall back for the added Pokémon only: their own
 * abilities, and the moves they learn in Pokémon Scarlet and Violet (the
 * closest published list to their Champions movepools).
 */
export function championsGeneration(calc: Calc): Calc {
    if (cached?.calc === calc) return cached.generation;
    const champions = calc.Generations.get(0);
    const gen9 = calc.Generations.get(9);

    const species = new Set(CALC_SPECIES_ADDITIONS.map(toID));
    const items = new Set(CALC_ITEM_ADDITIONS.map(toID));
    const abilities = new Set<string>();
    const moves = new Set<string>();
    const speciesTable = withOverrides(gen9.species);
    for (const id of species) {
        const data = speciesTable.get(id);
        // The calculator lists one ability per Pokémon; the dex has all of them.
        for (const ability of [
            ...Object.values(data?.abilities ?? {}),
            ...Object.values(getPokemon(id)?.abilities ?? {}),
        ]) {
            abilities.add(toID(String(ability)));
        }
        const learnset = getFullLearnset(data?.baseSpecies ?? data?.name ?? id) ?? {};
        for (const [move, sources] of Object.entries(learnset)) {
            if (sources.some((source) => source.startsWith("9"))) moves.add(move);
        }
    }

    const withFallback = (table: Calc, fallback: Calc, allowed: Set<string>) => ({
        get: (id: string) => table.get(id) ?? (allowed.has(id) ? fallback.get(id) : undefined),
        *[Symbol.iterator]() {
            yield* table;
            for (const id of allowed) {
                if (!table.get(id) && fallback.get(id)) yield fallback.get(id);
            }
        },
    });

    const generation = {
        num: champions.num,
        natures: champions.natures,
        types: champions.types,
        species: withFallback(champions.species, speciesTable, species),
        items: withFallback(champions.items, gen9.items, items),
        abilities: withFallback(
            champions.abilities,
            { get: (id: string) => gen9.abilities.get(id) ?? EXTRA_ABILITIES[id] },
            new Set([...abilities, ...Object.keys(EXTRA_ABILITIES)]),
        ),
        moves: withFallback(champions.moves, gen9.moves, moves),
    };
    cached = { calc, generation };
    return generation;
}
