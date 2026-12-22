import { getAllPokemonNames, getPokemon, toID } from "../data-loader.js";
import type { BaseStats } from "../types.js";

/**
 * A Mega Evolution available within a regulation.
 *
 * Records the Pokémon species that can Mega-evolve, the item that triggers
 * it, and the post-Mega stat line. Champions uses the Omni Ring: only one
 * Mega Stone can be held on a team at a time, but the post-Mega data still
 * needs to be surfaced by the teambuilder so type-coverage and threat-matrix
 * analyses can reflect the "as-Mega" state.
 *
 * The post-Mega fields are optional because Champions introduces exclusive
 * Mega forms (e.g. Meganium-Mega) whose canonical data has not been
 * published by The Pokémon Company at the time of writing. Callers must
 * handle `undefined` post-Mega fields gracefully — typically by falling
 * back to the base Pokémon's data and showing a "data pending" notice.
 */
export interface MegaForm {
    /** Base Pokémon display name, e.g. "Charizard". */
    basePokemon: string;
    /**
     * Showdown form id (result of `toID()` on the mega display name), e.g.
     * "charizardmegax". `undefined` for Champions-exclusive Megas that
     * Showdown does not model.
     */
    formId?: string;
    /** Mega display name, e.g. "Charizard-Mega-X". */
    megaName: string;
    /** Item that triggers the Mega Evolution, e.g. "Charizardite X". */
    megaStone: string;
    /** Post-Mega types. `undefined` while data is pending. */
    postMegaTypes?: string[];
    /** Post-Mega ability. `undefined` while data is pending. */
    postMegaAbility?: string;
    /** Post-Mega base stats. `undefined` while data is pending. */
    postMegaBaseStats?: BaseStats;
    /**
     * True for Megas that exist only on the Champions platform. Used by the
     * UI to show a "data pending" banner and by the roadmap to gate work
     * that requires authoritative values.
     */
    championsExclusive?: boolean;
    /** Free-form notes (source, caveats, etc.). Surfaced in UI tooltips. */
    notes?: string;
}

/**
 * Mega Evolution registry for Pokémon Champions — Regulation M-A (Omni Ring).
 *
 * Stat lines for the seven returning Gen 6/7 Megas are the canonical values
 * from Pokémon Showdown / Bulbapedia and match the pre-Champions data.
 * Meganium-Mega is marked championsExclusive with pending data — the field
 * is present so UI consumers can render it as a selectable option while
 * surfacing a "stats TBD" notice.
 */
export const CHAMPIONS_REGMA_MEGAS: MegaForm[] = [
    {
        basePokemon: "Charizard",
        megaName: "Charizard-Mega-X",
        formId: "charizardmegax",
        megaStone: "Charizardite X",
        postMegaTypes: ["Fire", "Dragon"],
        postMegaAbility: "Tough Claws",
        postMegaBaseStats: { hp: 78, atk: 130, def: 111, spa: 130, spd: 85, spe: 100 },
    },
    {
        basePokemon: "Charizard",
        megaName: "Charizard-Mega-Y",
        formId: "charizardmegay",
        megaStone: "Charizardite Y",
        postMegaTypes: ["Fire", "Flying"],
        postMegaAbility: "Drought",
        postMegaBaseStats: { hp: 78, atk: 104, def: 78, spa: 159, spd: 115, spe: 100 },
    },
    {
        basePokemon: "Gengar",
        megaName: "Gengar-Mega",
        formId: "gengarmega",
        megaStone: "Gengarite",
        postMegaTypes: ["Ghost", "Poison"],
        postMegaAbility: "Shadow Tag",
        postMegaBaseStats: { hp: 60, atk: 65, def: 80, spa: 170, spd: 95, spe: 130 },
    },
    {
        basePokemon: "Lucario",
        megaName: "Lucario-Mega",
        formId: "lucariomega",
        megaStone: "Lucarionite",
        postMegaTypes: ["Fighting", "Steel"],
        postMegaAbility: "Adaptability",
        postMegaBaseStats: { hp: 70, atk: 145, def: 88, spa: 140, spd: 70, spe: 112 },
    },
    {
        basePokemon: "Kangaskhan",
        megaName: "Kangaskhan-Mega",
        formId: "kangaskhanmega",
        megaStone: "Kangaskhanite",
        postMegaTypes: ["Normal"],
        postMegaAbility: "Parental Bond",
        postMegaBaseStats: { hp: 105, atk: 125, def: 100, spa: 60, spd: 100, spe: 100 },
    },
    {
        basePokemon: "Gyarados",
        megaName: "Gyarados-Mega",
        formId: "gyaradosmega",
        megaStone: "Gyaradosite",
        postMegaTypes: ["Water", "Dark"],
        postMegaAbility: "Mold Breaker",
        postMegaBaseStats: { hp: 95, atk: 155, def: 109, spa: 70, spd: 130, spe: 81 },
    },
    {
        basePokemon: "Gardevoir",
        megaName: "Gardevoir-Mega",
        formId: "gardevoirmega",
        megaStone: "Gardevoirite",
        postMegaTypes: ["Psychic", "Fairy"],
        postMegaAbility: "Pixilate",
        postMegaBaseStats: { hp: 68, atk: 85, def: 65, spa: 165, spd: 135, spe: 100 },
    },
    {
        basePokemon: "Meganium",
        megaName: "Meganium-Mega",
        megaStone: "Meganiumite",
        championsExclusive: true,
        notes:
            "Champions-exclusive Mega introduced alongside the Omni Ring. Post-Mega " +
            "types, ability, and base stats are pending authoritative publication " +
            "by The Pokémon Company — UI should render a 'stats TBD' notice.",
    },
];

/**
 * Build a Mega registry from the bundled dex for a regulation, excluding the
 * given base species (restricted Legendaries kept out of the ranked pool).
 *
 * Derived from the bundled Champions dataset (the same data powering usage-stat
 * lookups) rather than hand-authored: standard Gen 9 Showdown has no Mega
 * Evolutions, so every Mega forme present is Champions data with authoritative
 * post-Mega types/ability/base-stats and trigger-stone names — including the
 * Champions-exclusive Megas (Scrafty-Mega → Scraftinite, Meganium-Mega, …)
 * whose stats were still pending when M-A shipped. Deriving keeps the registry
 * in sync when the data package is refreshed, and avoids freezing a stale copy.
 * To regenerate/inspect, filter the dex for `forme` containing "Mega" with a
 * `requiredItem`.
 */
export function buildChampionsMegas(excludedBase: ReadonlySet<string>): MegaForm[] {
    const megas: MegaForm[] = [];
    for (const name of getAllPokemonNames()) {
        const species = getPokemon(name);
        if (!species?.forme || !/Mega/.test(species.forme) || !species.requiredItem) continue;
        if (excludedBase.has(toID(species.baseSpecies))) continue;
        megas.push({
            basePokemon: species.baseSpecies,
            megaName: species.name,
            formId: toID(species.name),
            megaStone: species.requiredItem,
            postMegaTypes: species.types,
            postMegaAbility: species.abilities?.["0"],
            postMegaBaseStats: species.baseStats,
        });
    }
    megas.sort((a, b) => a.megaName.localeCompare(b.megaName));
    return megas;
}

/**
 * Base species whose Mega formes exist in the Champions dataset but are NOT on
 * the Regulation M-B roster — restricted Legendaries/pseudo-Legendaries kept
 * out of the ranked pool. Everything else with a Mega forme + trigger stone is
 * legal, per the official roster rule (any roster Pokémon's Mega Evolution may
 * be used). Base-species legality is also enforced separately against the KV
 * allow-list, so this exclusion is about keeping the registry semantically
 * accurate rather than a security boundary.
 */
const REGMB_MEGA_EXCLUDED_BASE = new Set(
    ["Diancie", "Latias", "Latios", "Mewtwo", "Salamence", "Zygarde"].map(toID),
);

/**
 * Mega Evolution registry for Pokémon Champions — Regulation M-B (Omni Ring).
 *
 * Broader than M-A's curated eight: M-B enables the Mega of any roster Pokémon
 * that has one (66 Megas as of 2026-07).
 */
export const CHAMPIONS_REGMB_MEGAS: MegaForm[] = buildChampionsMegas(REGMB_MEGA_EXCLUDED_BASE);

/**
 * Reg M-C (2026-09-08): every M-B Mega plus Salamence-Mega, Golisopod-Mega,
 * Baxcalibur-Mega and the Z-Megas (Absol/Garchomp/Lucario). The bundled dex
 * snapshot predates M-C, so new forms absent from it are listed with
 * `championsExclusive: true` and pending data.
 */
const REGMC_MEGA_EXCLUDED_BASE = new Set(
    ["Diancie", "Latias", "Latios", "Mewtwo", "Zygarde"].map(toID),
);
/**
 * Megas the bundled dex snapshot does not model. Names, Mega Stones and
 * abilities are taken from Smogon's 2026-10 M-C ladder data, where each of
 * these appears holding exactly this stone with exactly this ability; the
 * stone display names are the ladder's item ids re-cased, so they match by
 * `toID()`. Post-Mega types and base stats are not in the ladder data; they
 * come from `@smogon/calc`'s Champions data (0.12.0, which models the game
 * through M-C), and a test checks they still match it.
 */
const REGMC_NEW_MEGAS_PENDING: MegaForm[] = [
    // New with Regulation M-C.
    {
        basePokemon: "Golisopod",
        megaName: "Golisopod-Mega",
        megaStone: "Golisopite",
        postMegaAbility: "Tough Claws",
        postMegaTypes: ["Bug", "Steel"],
        postMegaBaseStats: { hp: 75, atk: 150, def: 175, spa: 70, spd: 120, spe: 40 },
        championsExclusive: true,
    },
    {
        basePokemon: "Baxcalibur",
        megaName: "Baxcalibur-Mega",
        megaStone: "Baxcalibrite",
        postMegaAbility: "Thermal Exchange",
        postMegaTypes: ["Dragon", "Ice"],
        postMegaBaseStats: { hp: 115, atk: 175, def: 117, spa: 105, spd: 101, spe: 87 },
        championsExclusive: true,
    },
    {
        basePokemon: "Absol",
        megaName: "Absol-Mega-Z",
        megaStone: "Absolite Z",
        postMegaAbility: "Sharpness",
        postMegaTypes: ["Dark", "Ghost"],
        postMegaBaseStats: { hp: 65, atk: 154, def: 60, spa: 75, spd: 60, spe: 151 },
        championsExclusive: true,
    },
    {
        basePokemon: "Garchomp",
        megaName: "Garchomp-Mega-Z",
        megaStone: "Garchompite Z",
        postMegaAbility: "Levitate",
        postMegaTypes: ["Dragon"],
        postMegaBaseStats: { hp: 108, atk: 130, def: 85, spa: 141, spd: 85, spe: 151 },
        championsExclusive: true,
    },
    {
        basePokemon: "Lucario",
        megaName: "Lucario-Mega-Z",
        megaStone: "Lucarionite Z",
        postMegaAbility: "Aura Guard",
        postMegaTypes: ["Fighting", "Steel"],
        postMegaBaseStats: { hp: 70, atk: 100, def: 70, spa: 164, spd: 70, spe: 151 },
        championsExclusive: true,
    },
    // On the ladder since Regulation M-B, but absent from the dex snapshot.
    {
        basePokemon: "Raichu",
        megaName: "Raichu-Mega-X",
        megaStone: "Raichunite X",
        postMegaAbility: "Electric Surge",
        postMegaTypes: ["Electric"],
        postMegaBaseStats: { hp: 60, atk: 135, def: 95, spa: 90, spd: 95, spe: 110 },
        championsExclusive: true,
    },
    {
        basePokemon: "Raichu",
        megaName: "Raichu-Mega-Y",
        megaStone: "Raichunite Y",
        postMegaAbility: "No Guard",
        postMegaTypes: ["Electric"],
        postMegaBaseStats: { hp: 60, atk: 100, def: 55, spa: 160, spd: 80, spe: 130 },
        championsExclusive: true,
    },
    {
        basePokemon: "Staraptor",
        megaName: "Staraptor-Mega",
        megaStone: "Staraptite",
        postMegaAbility: "Contrary",
        postMegaTypes: ["Fighting", "Flying"],
        postMegaBaseStats: { hp: 85, atk: 140, def: 100, spa: 60, spd: 90, spe: 110 },
        championsExclusive: true,
    },
    {
        basePokemon: "Glimmora",
        megaName: "Glimmora-Mega",
        megaStone: "Glimmoranite",
        postMegaAbility: "Adaptability",
        postMegaTypes: ["Rock", "Poison"],
        postMegaBaseStats: { hp: 83, atk: 90, def: 105, spa: 150, spd: 96, spe: 101 },
        championsExclusive: true,
    },
    {
        basePokemon: "Scovillain",
        megaName: "Scovillain-Mega",
        megaStone: "Scovillainite",
        postMegaAbility: "Spicy Spray",
        postMegaTypes: ["Grass", "Fire"],
        postMegaBaseStats: { hp: 65, atk: 138, def: 85, spa: 138, spd: 85, spe: 75 },
        championsExclusive: true,
    },
    {
        basePokemon: "Meowstic-F",
        megaName: "Meowstic-F-Mega",
        megaStone: "Meowsticite",
        postMegaAbility: "Trace",
        postMegaTypes: ["Psychic"],
        postMegaBaseStats: { hp: 74, atk: 48, def: 76, spa: 143, spd: 101, spe: 124 },
        championsExclusive: true,
    },
];
export const CHAMPIONS_REGMC_MEGAS: MegaForm[] = (() => {
    const fromDex = buildChampionsMegas(REGMC_MEGA_EXCLUDED_BASE);
    const known = new Set(fromDex.map((m) => m.megaName));
    return [...fromDex, ...REGMC_NEW_MEGAS_PENDING.filter((m) => !known.has(m.megaName))].sort(
        (a, b) => a.megaName.localeCompare(b.megaName),
    );
})();

/**
 * Reg M-D (2026-12-02): every M-C Mega plus Latias-Mega and Latios-Mega (in
 * the dex snapshot) and Heatran-Mega and the three Tatsugiri Megas (not in it).
 */
const REGMD_MEGA_EXCLUDED_BASE = new Set(["Diancie", "Mewtwo", "Zygarde"].map(toID));
/**
 * Megas new with M-D that the dex snapshot does not model. Types and base
 * stats agree between Pokémon Showdown master and @smogon/calc (2026-12-02);
 * Mega Tatsugiri's ability is Special Order (+1 Special Attack on entry).
 * Mega Heatran's is unconfirmed (Showdown: Water Compaction; the calculator:
 * Flash Fire), so it stays pending until M-D ladder data shows it. All three
 * Tatsugiri Megas use one stone.
 */
const REGMD_NEW_MEGAS_PENDING: MegaForm[] = [
    {
        basePokemon: "Heatran",
        megaName: "Heatran-Mega",
        megaStone: "Heatranite",
        postMegaTypes: ["Fire", "Steel"],
        postMegaBaseStats: { hp: 91, atk: 120, def: 106, spa: 175, spd: 141, spe: 67 },
        championsExclusive: true,
    },
    // Each form Mega Evolves from its own Tatsugiri, but the dex stores Droopy
    // and Stretchy as cosmetic forms the name lookup rejects. The form changes
    // nothing in battle, so all three validate as Tatsugiri holding the stone.
    ...(["Curly", "Droopy", "Stretchy"] as const).map(
        (form): MegaForm => ({
            basePokemon: "Tatsugiri",
            megaName: `Tatsugiri-${form}-Mega`,
            megaStone: "Tatsugirinite",
            postMegaAbility: "Special Order",
            postMegaTypes: ["Dragon", "Water"],
            postMegaBaseStats: { hp: 68, atk: 65, def: 90, spa: 135, spd: 125, spe: 92 },
            championsExclusive: true,
        }),
    ),
];
export const CHAMPIONS_REGMD_MEGAS: MegaForm[] = (() => {
    const fromDex = buildChampionsMegas(REGMD_MEGA_EXCLUDED_BASE);
    const known = new Set(fromDex.map((m) => m.megaName));
    const pending = [...REGMC_NEW_MEGAS_PENDING, ...REGMD_NEW_MEGAS_PENDING];
    return [...fromDex, ...pending.filter((m) => !known.has(m.megaName))].sort((a, b) =>
        a.megaName.localeCompare(b.megaName),
    );
})();
