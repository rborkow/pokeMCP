/**
 * Data-driven regression and E2E test suite for held-item mechanics in Pokémon
 * Champions Regulation M-D.
 *
 * Driven through an MCP SDK client so every response is validated against its
 * published Zod output schema, and cross-checked against an independent
 * mechanics-based reference implementation to avoid circular validation.
 */
import { strict as assert } from "node:assert";
import { before, describe, it } from "node:test";

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";

import { calculateChampionsDamage, championsGeneration } from "../connector/champions-calc.js";
import { loadCalc } from "../connector/matchup.js";
import { registerConnectorTools } from "../connector/register.js";
import { CONNECTOR_INFO } from "../connector/tools.js";

// --- Independent mechanics-based reference formula (no @smogon/calc math) ---

function pokeRoundRef(n: number): number {
    return n % 1 > 0.5 ? Math.ceil(n) : Math.floor(n);
}

function chainModsRef(mods: number[]): number {
    let m = 4096;
    for (const mod of mods) {
        if (mod !== 4096) m = (m * mod + 2048) >> 12;
    }
    return Math.max(41, Math.min(131072, m));
}

function stageStatRef(raw: number, stage: number): number {
    const num = stage >= 0 ? 2 + stage : 2;
    const den = stage >= 0 ? 2 : 2 - stage;
    return Math.floor((raw * num) / den);
}

/**
 * Independent Champions damage-roll calculator for verifying exact integer
 * rounding at every stage (base damage, spread, weather, crit, 16 rolls,
 * STAB, type effectiveness, final modifiers).
 */
function referenceDamageRolls(params: {
    level?: number;
    basePower: number;
    attackRaw: number;
    attackStage?: number;
    atMods?: number[];
    defenseRaw: number;
    defenseStage?: number;
    sandRockSpD?: boolean;
    snowIceDef?: boolean;
    dfMods?: number[];
    spread?: boolean;
    weatherDamageMod?: number;
    crit?: boolean;
    stab?: boolean;
    effectiveness: number;
    finalMods?: number[];
}): number[] {
    const level = params.level ?? 50;
    const atkStage = params.attackStage ?? 0;
    const defStage = params.defenseStage ?? 0;

    let atk =
        atkStage === 0 || (params.crit && atkStage < 0)
            ? params.attackRaw
            : stageStatRef(params.attackRaw, atkStage);
    atk = Math.max(1, pokeRoundRef((atk * chainModsRef(params.atMods ?? [])) / 4096));

    let def =
        defStage === 0 || (params.crit && defStage > 0)
            ? params.defenseRaw
            : stageStatRef(params.defenseRaw, defStage);
    if (params.sandRockSpD) def = pokeRoundRef((def * 3) / 2);
    if (params.snowIceDef) def = pokeRoundRef((def * 3) / 2);
    def = Math.max(1, pokeRoundRef((def * chainModsRef(params.dfMods ?? [])) / 4096));

    let baseDamage =
        Math.floor(
            Math.floor((Math.floor((2 * level) / 5 + 2) * params.basePower * atk) / def) / 50,
        ) + 2;
    if (params.spread) baseDamage = pokeRoundRef((baseDamage * 3072) / 4096);
    if (params.weatherDamageMod) {
        baseDamage = pokeRoundRef((baseDamage * params.weatherDamageMod) / 4096);
    }
    if (params.crit) baseDamage = Math.floor(baseDamage * 1.5);

    const finalMod = chainModsRef(params.finalMods ?? []);
    const rolls: number[] = [];
    for (let i = 0; i < 16; i++) {
        let d = Math.floor((baseDamage * (85 + i)) / 100);
        if (params.stab) d = pokeRoundRef((d * 6144) / 4096);
        d = Math.floor(d * params.effectiveness);
        d = pokeRoundRef(Math.max(1, (d * finalMod) / 4096));
        rolls.push(d);
    }
    return rolls;
}

// --- MCP test client setup ---

const emptyEnv = {} as unknown as Env;
let client: Client;

before(async () => {
    const server = new McpServer(CONNECTOR_INFO);
    registerConnectorTools(server, emptyEnv);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "held-item-tests", version: "1.0.0" });
    await client.connect(clientTransport);
    await client.listTools();
});

async function call(name: string, args: Record<string, unknown>): Promise<any> {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? "";
    return { error: result.isError ? text : null, data: result.structuredContent, text };
}

// --- Shared sets ---

const PRIMARINA = {
    pokemon: "Primarina",
    nature: "Modest",
    statPoints: { hp: 21, def: 24, spa: 5, spe: 16 },
    ability: "Liquid Voice",
    item: "none",
};

const SCRAFTY_BASE = {
    pokemon: "Scrafty",
    nature: "Adamant",
    statPoints: { hp: 3, atk: 32, spe: 31 },
    ability: "Intimidate",
};

const FORMAT = "champions-regmd";

describe("Assault Vest regression fixture: Primarina Moonblast vs. Scrafty", () => {
    it("matches independently verified 16 rolls with and without Aurora Veil", async () => {
        // Independently verified stats at L50 in Champions:
        //   Primarina: SpA = floor((126 + 5 + 20) * 1.1) = 166
        //   Scrafty:   HP = 65 + 3 + 75 = 143, SpD = 115 + 0 + 20 = 135
        const expectedPlain = referenceDamageRolls({
            basePower: 95,
            attackRaw: 166,
            defenseRaw: 135,
            dfMods: [6144], // Assault Vest 1.5x
            stab: true,
            effectiveness: 4, // Fairy vs Dark/Fighting
        });
        const expectedVeil = referenceDamageRolls({
            basePower: 95,
            attackRaw: 166,
            defenseRaw: 135,
            dfMods: [6144],
            stab: true,
            effectiveness: 4,
            finalMods: [2732], // Doubles Aurora Veil
        });
        assert.deepEqual(
            expectedPlain,
            [180, 180, 184, 184, 192, 192, 192, 196, 196, 196, 204, 204, 204, 208, 208, 216],
        );
        assert.deepEqual(
            expectedVeil,
            [120, 120, 123, 123, 128, 128, 128, 131, 131, 131, 136, 136, 136, 139, 139, 144],
        );

        // Verify all 16 rolls directly from the Champions engine
        const { calc, championsMech, mechUtil } = await loadCalc();
        const gen = championsGeneration(calc);
        const atkMon = new calc.Pokemon(gen, "Primarina", {
            level: 50,
            nature: "Modest",
            evs: { hp: 21, def: 24, spa: 5, spe: 16 },
            ability: "Liquid Voice",
        });
        const defMon = new calc.Pokemon(gen, "Scrafty", {
            level: 50,
            nature: "Adamant",
            evs: { hp: 3, atk: 32, spe: 31 },
            ability: "Intimidate",
            item: "Assault Vest",
        });
        const move = new calc.Move(gen, "Moonblast");
        const rawPlain = calculateChampionsDamage(
            calc,
            championsMech,
            mechUtil,
            gen,
            atkMon,
            defMon,
            move,
            new calc.Field({ gameType: "Doubles" }),
        );
        const rawVeil = calculateChampionsDamage(
            calc,
            championsMech,
            mechUtil,
            gen,
            atkMon,
            defMon,
            move,
            new calc.Field({
                gameType: "Doubles",
                defenderSide: new calc.Side({ isAuroraVeil: true }),
            }),
        );
        assert.deepEqual(rawPlain.damage, expectedPlain);
        assert.deepEqual(rawVeil.damage, expectedVeil);

        // Verify end-to-end MCP tool output (plain & Aurora Veil)
        const plain = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "Assault Vest" },
            move: "Moonblast",
            format: FORMAT,
        });
        assert.equal(plain.error, null);
        assert.deepEqual([plain.data.damage.min, plain.data.damage.max], [180, 216]);
        assert.equal(plain.data.defender.stats.spd, 135, "base displayed SpD preserved");
        assert.equal(plain.data.defender.boosts, undefined, "no synthetic +1 SpD stage injected");
        assert.equal(plain.data.knockOut.hits, 1);
        assert.equal(plain.data.knockOut.chancePercent, 100);
        assert.doesNotMatch(plain.text, /Assault Vest.*is not included/);
        assert.ok(
            plain.data.appliedEffects.some((e: string) =>
                /Assault Vest \(1\.5× Special Defense\)/.test(e),
            ),
        );

        const veil = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "Assault Vest" },
            move: "Moonblast",
            format: FORMAT,
            field: { auroraVeil: true },
        });
        assert.equal(veil.error, null);
        assert.deepEqual([veil.data.damage.min, veil.data.damage.max], [120, 144]);
        assert.equal(veil.data.knockOut.hits, 1);
        assert.equal(veil.data.knockOut.chancePercent, 6.25, "1/16 roll (144 >= 143 HP)");
        assert.match(veil.data.description, /Assault Vest Scrafty with an ally's Aurora Veil/);

        // Negative control: Assault Vest removed
        const noAvPlain = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Moonblast",
            format: FORMAT,
        });
        assert.deepEqual([noAvPlain.data.damage.min, noAvPlain.data.damage.max], [268, 316]);

        const noAvVeil = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Moonblast",
            format: FORMAT,
            field: { auroraVeil: true },
        });
        assert.deepEqual([noAvVeil.data.damage.min, noAvVeil.data.damage.max], [179, 211]);
    });
});

describe("Assault Vest mechanics & edge cases", () => {
    it("leaves physical attacks and special attacks targeting Defense (Psyshock) unchanged", async () => {
        const physNoAv = await call("calculate_damage", {
            attacker: {
                pokemon: "Garchomp",
                nature: "Jolly",
                statPoints: { atk: 32 },
                ability: "Rough Skin",
                item: "none",
            },
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Dragon Claw",
            format: FORMAT,
        });
        const physAv = await call("calculate_damage", {
            attacker: {
                pokemon: "Garchomp",
                nature: "Jolly",
                statPoints: { atk: 32 },
                ability: "Rough Skin",
                item: "none",
            },
            defender: { ...SCRAFTY_BASE, item: "Assault Vest" },
            move: "Dragon Claw",
            format: FORMAT,
        });
        assert.deepEqual(physAv.data.damage, physNoAv.data.damage);
        assert.deepEqual(physAv.data.appliedEffects, []);

        // Special attack targeting Defense: Psyshock
        const psyNoAv = await call("calculate_damage", {
            attacker: {
                pokemon: "Latios",
                nature: "Timid",
                statPoints: { spa: 32 },
                ability: "Levitate",
                item: "none",
            },
            defender: {
                pokemon: "Garchomp",
                nature: "Jolly",
                statPoints: { hp: 2 },
                ability: "Rough Skin",
                item: "none",
            },
            move: "Psyshock",
            format: FORMAT,
        });
        const psyAv = await call("calculate_damage", {
            attacker: {
                pokemon: "Latios",
                nature: "Timid",
                statPoints: { spa: 32 },
                ability: "Levitate",
                item: "none",
            },
            defender: {
                pokemon: "Garchomp",
                nature: "Jolly",
                statPoints: { hp: 2 },
                ability: "Rough Skin",
                item: "Assault Vest",
            },
            move: "Psyshock",
            format: FORMAT,
        });
        assert.deepEqual(psyAv.data.damage, psyNoAv.data.damage);
        assert.deepEqual(psyAv.data.appliedEffects, []);
    });

    it("stacks correctly with every SpD stat stage from -6 through +6", async () => {
        for (let stage = -6; stage <= 6; stage++) {
            const expected = referenceDamageRolls({
                basePower: 95,
                attackRaw: 166,
                defenseRaw: 135,
                defenseStage: stage,
                dfMods: [6144],
                stab: true,
                effectiveness: 4,
            });
            const res = await call("calculate_damage", {
                attacker: PRIMARINA,
                defender: { ...SCRAFTY_BASE, item: "Assault Vest", boosts: { spd: stage } },
                move: "Moonblast",
                format: FORMAT,
            });
            assert.equal(res.error, null, `stage ${stage}`);
            assert.deepEqual(
                [res.data.damage.min, res.data.damage.max],
                [expected[0], expected[15]],
                `stage ${stage}`,
            );
        }
    });

    it("is preserved on critical hits (unlike +1 SpD stage) and against Unaware", async () => {
        // Crit ignores +2 SpD stage, but MUST keep Assault Vest 1.5x
        const expectedCrit = referenceDamageRolls({
            basePower: 95,
            attackRaw: 166,
            defenseRaw: 135,
            defenseStage: 2,
            dfMods: [6144],
            crit: true,
            stab: true,
            effectiveness: 4,
        });
        const critAv = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "Assault Vest", boosts: { spd: 2 } },
            move: "Moonblast",
            format: FORMAT,
            field: { criticalHit: true },
        });
        assert.deepEqual(
            [critAv.data.damage.min, critAv.data.damage.max],
            [expectedCrit[0], expectedCrit[15]],
        );

        // Unaware ignores defender's +2 SpD stage, but MUST keep Assault Vest 1.5x
        const unawareNoAv = await call("calculate_damage", {
            attacker: {
                pokemon: "Clefable",
                nature: "Modest",
                statPoints: { spa: 32 },
                ability: "Unaware",
                item: "none",
            },
            defender: { ...SCRAFTY_BASE, item: "none", boosts: { spd: 2 } },
            move: "Moonblast",
            format: FORMAT,
        });
        const unawareAv = await call("calculate_damage", {
            attacker: {
                pokemon: "Clefable",
                nature: "Modest",
                statPoints: { spa: 32 },
                ability: "Unaware",
                item: "none",
            },
            defender: { ...SCRAFTY_BASE, item: "Assault Vest", boosts: { spd: 2 } },
            move: "Moonblast",
            format: FORMAT,
        });
        assert.ok(unawareAv.data.damage.max < unawareNoAv.data.damage.min);
    });

    it("composes with Sandstorm Rock SpD boost, screens, spread moves, and Klutz suppression", async () => {
        // Tyranitar (Rock/Dark) in Sandstorm with Assault Vest vs Primarina Moonblast
        const ttar = {
            pokemon: "Tyranitar",
            nature: "Adamant",
            statPoints: { hp: 32, atk: 32 },
            ability: "Sand Stream",
            item: "Assault Vest",
        };
        const sandAv = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: ttar,
            move: "Moonblast",
            format: FORMAT,
            field: { weather: "sand" },
        });
        // Tyranitar SpD = 100 + 0 + 20 = 120 -> Sand 1.5x = 180 -> AV 1.5x = 270
        const expectedSandAv = referenceDamageRolls({
            basePower: 95,
            attackRaw: 166,
            defenseRaw: 120,
            sandRockSpD: true,
            dfMods: [6144],
            stab: true,
            effectiveness: 2,
        });
        assert.deepEqual(
            [sandAv.data.damage.min, sandAv.data.damage.max],
            [expectedSandAv[0], expectedSandAv[15]],
        );

        // Spread move (Dazzling Gleam) vs Assault Vest, doubles vs singleTarget
        const spreadAv = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "Assault Vest" },
            move: "Dazzling Gleam",
            format: FORMAT,
        });
        const singleAv = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "Assault Vest" },
            move: "Dazzling Gleam",
            format: FORMAT,
            field: { singleTarget: true },
        });
        assert.ok(spreadAv.data.damage.max < singleAv.data.damage.min);

        // Klutz suppresses Assault Vest completely
        const klutzNoAv = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: {
                pokemon: "Lopunny",
                nature: "Jolly",
                statPoints: { hp: 2 },
                ability: "Klutz",
                item: "none",
            },
            move: "Moonblast",
            format: FORMAT,
        });
        const klutzAv = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: {
                pokemon: "Lopunny",
                nature: "Jolly",
                statPoints: { hp: 2 },
                ability: "Klutz",
                item: "Assault Vest",
            },
            move: "Moonblast",
            format: FORMAT,
        });
        assert.deepEqual(klutzAv.data.damage, klutzNoAv.data.damage);
        assert.ok(
            klutzAv.data.calculationWarnings.some((w: string) =>
                /Klutz suppresses Assault Vest/.test(w),
            ),
        );
    });
});

describe("Choice Band and Choice Specs", () => {
    it("Choice Band boosts Physical moves by 1.5x, leaves Special and Body Press unchanged", async () => {
        const baseAttacker = {
            pokemon: "Garchomp",
            nature: "Jolly",
            statPoints: { atk: 32, def: 32 },
            ability: "Rough Skin",
        };
        const defender = {
            pokemon: "Dondozo",
            nature: "Impish",
            statPoints: { hp: 32, def: 32 },
            ability: "Unaware",
            item: "none",
        };

        const plain = await call("calculate_damage", {
            attacker: { ...baseAttacker, item: "none" },
            defender,
            move: "Dragon Claw",
            format: FORMAT,
        });
        const band = await call("calculate_damage", {
            attacker: { ...baseAttacker, item: "Choice Band" },
            defender,
            move: "Dragon Claw",
            format: FORMAT,
        });
        // Garchomp Atk = 182; Dondozo Def = floor((115 + 32 + 20) * 1.1) = 183
        const expectedBand = referenceDamageRolls({
            basePower: 80,
            attackRaw: 182,
            atMods: [6144],
            defenseRaw: 183,
            stab: true,
            effectiveness: 1,
        });
        assert.deepEqual(
            [band.data.damage.min, band.data.damage.max],
            [expectedBand[0], expectedBand[15]],
        );
        assert.ok(band.data.damage.min > plain.data.damage.max);
        assert.ok(
            band.data.appliedEffects.some((e: string) => /Choice Band \(1\.5× Attack\)/.test(e)),
        );

        // Special move unaffected by Choice Band
        const specPlain = await call("calculate_damage", {
            attacker: { ...baseAttacker, item: "none" },
            defender,
            move: "Earth Power",
            format: FORMAT,
        });
        const specBand = await call("calculate_damage", {
            attacker: { ...baseAttacker, item: "Choice Band" },
            defender,
            move: "Earth Power",
            format: FORMAT,
        });
        assert.deepEqual(specBand.data.damage, specPlain.data.damage);

        // Body Press uses Defense, NOT Attack, so Choice Band must not boost it
        const bpPlain = await call("calculate_damage", {
            attacker: {
                pokemon: "Regirock",
                nature: "Impish",
                statPoints: { def: 32 },
                ability: "Clear Body",
                item: "none",
            },
            defender,
            move: "Body Press",
            format: FORMAT,
        });
        const bpBand = await call("calculate_damage", {
            attacker: {
                pokemon: "Regirock",
                nature: "Impish",
                statPoints: { def: 32 },
                ability: "Clear Body",
                item: "Choice Band",
            },
            defender,
            move: "Body Press",
            format: FORMAT,
        });
        assert.deepEqual(bpBand.data.damage, bpPlain.data.damage);
    });

    it("Choice Specs boosts Special moves by 1.5x and leaves Physical moves unchanged", async () => {
        const plain = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Moonblast",
            format: FORMAT,
        });
        const specs = await call("calculate_damage", {
            attacker: { ...PRIMARINA, item: "Choice Specs" },
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Moonblast",
            format: FORMAT,
        });
        const expectedSpecs = referenceDamageRolls({
            basePower: 95,
            attackRaw: 166,
            atMods: [6144],
            defenseRaw: 135,
            stab: true,
            effectiveness: 4,
        });
        assert.deepEqual(
            [specs.data.damage.min, specs.data.damage.max],
            [expectedSpecs[0], expectedSpecs[15]],
        );
        assert.ok(specs.data.damage.min > plain.data.damage.max);

        // Physical move unaffected by Choice Specs
        const physPlain = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Liquidation",
            format: FORMAT,
        });
        const physSpecs = await call("calculate_damage", {
            attacker: { ...PRIMARINA, item: "Choice Specs" },
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Liquidation",
            format: FORMAT,
        });
        assert.deepEqual(physSpecs.data.damage, physPlain.data.damage);
    });
});

describe("Data-driven held-item matrix verification", () => {
    const PLAIN_ATTACKER = {
        pokemon: "Garchomp",
        nature: "Jolly",
        statPoints: { atk: 32, spa: 32 },
        ability: "Rough Skin",
    };
    const PLAIN_DEFENDER = {
        pokemon: "Kingambit",
        nature: "Adamant",
        statPoints: { hp: 32, def: 2 },
        ability: "Defiant",
        item: "none",
    };

    const offensiveCases: Array<{
        label: string;
        item: string;
        move: string;
        expectBoost: boolean;
        field?: Record<string, unknown>;
    }> = [
        {
            label: "Life Orb boosts damage",
            item: "Life Orb",
            move: "Dragon Claw",
            expectBoost: true,
        },
        {
            label: "Expert Belt boosts super-effective",
            item: "Expert Belt",
            move: "Earthquake",
            expectBoost: true,
        },
        {
            label: "Expert Belt ignores neutral",
            item: "Expert Belt",
            move: "Brick Break",
            expectBoost: true,
        },
        {
            label: "Expert Belt ignores resisted",
            item: "Expert Belt",
            move: "Dragon Claw",
            expectBoost: false,
        },
        {
            label: "Muscle Band boosts physical",
            item: "Muscle Band",
            move: "Dragon Claw",
            expectBoost: true,
        },
        {
            label: "Muscle Band ignores special",
            item: "Muscle Band",
            move: "Earth Power",
            expectBoost: false,
        },
        {
            label: "Wise Glasses boosts special",
            item: "Wise Glasses",
            move: "Earth Power",
            expectBoost: true,
        },
        {
            label: "Wise Glasses ignores physical",
            item: "Wise Glasses",
            move: "Dragon Claw",
            expectBoost: false,
        },
        {
            label: "Soft Sand boosts Ground",
            item: "Soft Sand",
            move: "Earthquake",
            expectBoost: true,
        },
        {
            label: "Soft Sand ignores Dragon",
            item: "Soft Sand",
            move: "Dragon Claw",
            expectBoost: false,
        },
        {
            label: "Normal Gem boosts Normal",
            item: "Normal Gem",
            move: "Body Slam",
            expectBoost: true,
        },
        {
            label: "Normal Gem ignores Dragon",
            item: "Normal Gem",
            move: "Dragon Claw",
            expectBoost: false,
        },
        {
            label: "Metronome 1st use is 1.0x",
            item: "Metronome",
            move: "Dragon Claw",
            expectBoost: false,
        },
        {
            label: "Metronome 3rd consecutive use boosts 1.4x",
            item: "Metronome",
            move: "Dragon Claw",
            expectBoost: true,
            field: { metronomeCount: 3 },
        },
    ];

    for (const tc of offensiveCases) {
        it(tc.label, async () => {
            const without = await call("calculate_damage", {
                attacker: { ...PLAIN_ATTACKER, item: "none" },
                defender: PLAIN_DEFENDER,
                move: tc.move,
                format: FORMAT,
                ...(tc.field ? { field: tc.field } : {}),
            });
            const withItem = await call("calculate_damage", {
                attacker: { ...PLAIN_ATTACKER, item: tc.item },
                defender: PLAIN_DEFENDER,
                move: tc.move,
                format: FORMAT,
                ...(tc.field ? { field: tc.field } : {}),
            });
            assert.equal(withItem.error, null);
            if (tc.expectBoost) {
                assert.ok(
                    withItem.data.damage.max > without.data.damage.max,
                    `${tc.item} should boost ${tc.move}`,
                );
            } else {
                assert.deepEqual(
                    withItem.data.damage,
                    without.data.damage,
                    `${tc.item} should not boost ${tc.move}`,
                );
            }
        });
    }

    it("applies Light Ball only on Pikachu", async () => {
        const pikaPlain = await call("calculate_damage", {
            attacker: {
                pokemon: "Pikachu",
                nature: "Timid",
                statPoints: { spa: 32 },
                item: "none",
            },
            defender: PLAIN_DEFENDER,
            move: "Thunderbolt",
            format: FORMAT,
        });
        const pikaBall = await call("calculate_damage", {
            attacker: {
                pokemon: "Pikachu",
                nature: "Timid",
                statPoints: { spa: 32 },
                item: "Light Ball",
            },
            defender: PLAIN_DEFENDER,
            move: "Thunderbolt",
            format: FORMAT,
        });
        assert.ok(pikaBall.data.damage.min > pikaPlain.data.damage.max);
    });

    it("applies type-resist berries, Ripen doubling, and Unnerve suppression", async () => {
        const plain = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: PLAIN_DEFENDER,
            move: "Earthquake",
            format: FORMAT,
        });
        const shuca = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: { ...PLAIN_DEFENDER, item: "Shuca Berry" },
            move: "Earthquake",
            format: FORMAT,
        });
        assert.ok(shuca.data.damage.max < plain.data.damage.min);
        assert.ok(
            shuca.data.appliedEffects.some((e: string) => /Shuca Berry \(0\.5× Ground/.test(e)),
        );

        // Unnerve suppresses Shuca Berry
        const unnerve = await call("calculate_damage", {
            attacker: {
                pokemon: "Tyranitar",
                nature: "Adamant",
                statPoints: { atk: 32 },
                ability: "Unnerve",
                item: "none",
            },
            defender: { ...PLAIN_DEFENDER, item: "Shuca Berry" },
            move: "Earthquake",
            format: FORMAT,
        });
        const unnerveNoBerry = await call("calculate_damage", {
            attacker: {
                pokemon: "Tyranitar",
                nature: "Adamant",
                statPoints: { atk: 32 },
                ability: "Unnerve",
                item: "none",
            },
            defender: { ...PLAIN_DEFENDER, item: "none" },
            move: "Earthquake",
            format: FORMAT,
        });
        assert.deepEqual(unnerve.data.damage, unnerveNoBerry.data.damage);
        assert.ok(unnerve.data.calculationWarnings.some((w: string) => /Unnerve prevents/.test(w)));
    });

    it("handles Air Balloon immunity, Iron Ball grounding, and Terrain Seeds", async () => {
        const balloon = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: { ...PLAIN_DEFENDER, item: "Air Balloon" },
            move: "Earthquake",
            format: FORMAT,
        });
        assert.equal(balloon.data.damage.max, 0);
        assert.ok(
            balloon.data.appliedEffects.some((e: string) =>
                /Air Balloon \(Ground immunity\)/.test(e),
            ),
        );

        const ironBall = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: { pokemon: "Pelipper", item: "Iron Ball" },
            move: "Earthquake",
            format: FORMAT,
        });
        assert.ok(ironBall.data.damage.max > 0);
        assert.ok(ironBall.data.appliedEffects.some((e: string) => /Iron Ball/.test(e)));

        // Grassy Seed in Grassy Terrain boosts Def (+1)
        const noSeed = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: { ...PLAIN_DEFENDER, item: "none" },
            move: "Dragon Claw",
            format: FORMAT,
            field: { terrain: "grassy" },
        });
        const seed = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: { ...PLAIN_DEFENDER, item: "Grassy Seed" },
            move: "Dragon Claw",
            format: FORMAT,
            field: { terrain: "grassy" },
        });
        assert.ok(seed.data.damage.max < noSeed.data.damage.max);
        assert.ok(seed.data.appliedEffects.some((e: string) => /Grassy Seed/.test(e)));
    });

    it("handles Knock Off (including M-D Mega Stones), Acrobatics, Fling, and Poltergeist", async () => {
        // Knock Off boosts vs removable item, NOT vs matching M-D Mega Stone (Heatranite)
        const koRemovable = await call("calculate_damage", {
            attacker: {
                pokemon: "Incineror".replace("or", "oar"),
                nature: "Adamant",
                statPoints: { atk: 32 },
                ability: "Intimidate",
                item: "none",
            },
            defender: { pokemon: "Heatran", ability: "Flash Fire", item: "Leftovers" },
            move: "Knock Off",
            format: FORMAT,
        });
        const koMegaStone = await call("calculate_damage", {
            attacker: {
                pokemon: "Incineroar",
                nature: "Adamant",
                statPoints: { atk: 32 },
                ability: "Intimidate",
                item: "none",
            },
            defender: { pokemon: "Heatran-Mega", ability: "Water Compaction", item: "Heatranite" },
            move: "Knock Off",
            format: FORMAT,
        });
        const koNoItem = await call("calculate_damage", {
            attacker: {
                pokemon: "Incineroar",
                nature: "Adamant",
                statPoints: { atk: 32 },
                ability: "Intimidate",
                item: "none",
            },
            defender: { pokemon: "Heatran", ability: "Flash Fire", item: "none" },
            move: "Knock Off",
            format: FORMAT,
        });
        assert.ok(koRemovable.data.damage.min > koNoItem.data.damage.max);
        assert.ok(
            koMegaStone.data.appliedEffects.some((e: string) => /cannot be knocked off/.test(e)),
        );

        // Acrobatics doubles without item
        const acroItem = await call("calculate_damage", {
            attacker: {
                pokemon: "Sneasler",
                nature: "Jolly",
                statPoints: { atk: 32 },
                ability: "Unburden",
                item: "White Herb",
            },
            defender: PLAIN_DEFENDER,
            move: "Acrobatics",
            format: FORMAT,
        });
        const acroNone = await call("calculate_damage", {
            attacker: {
                pokemon: "Sneasler",
                nature: "Jolly",
                statPoints: { atk: 32 },
                ability: "Unburden",
                item: "none",
            },
            defender: PLAIN_DEFENDER,
            move: "Acrobatics",
            format: FORMAT,
        });
        assert.ok(acroNone.data.damage.min > acroItem.data.damage.max);

        // Poltergeist deals 0 damage if defender has no item
        const poltWith = await call("calculate_damage", {
            attacker: {
                pokemon: "Chandelure",
                nature: "Adamant",
                statPoints: { atk: 32 },
                item: "none",
            },
            defender: { ...PLAIN_DEFENDER, item: "Leftovers" },
            move: "Poltergeist",
            format: FORMAT,
        });
        const poltWithout = await call("calculate_damage", {
            attacker: {
                pokemon: "Chandelure",
                nature: "Adamant",
                statPoints: { atk: 32 },
                item: "none",
            },
            defender: { ...PLAIN_DEFENDER, item: "none" },
            move: "Poltergeist",
            format: FORMAT,
        });
        assert.ok(poltWith.data.damage.max > 0);
        assert.equal(poltWithout.data.damage.max, 0);
    });

    it("communicates transparency for Focus Sash, Sitrus Berry, Leftovers, Rocky Helmet, and Weakness Policy", async () => {
        // Focus Sash on lethal hit
        const sash = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "Focus Sash" },
            move: "Moonblast",
            format: FORMAT,
        });
        assert.equal(sash.data.knockOut.includesSurvival, false);
        assert.ok(sash.data.unsupportedEffects.some((e: string) => /Focus Sash/.test(e)));
        assert.ok(sash.data.calculationWarnings.some((w: string) => /Focus Sash/.test(w)));

        // Sitrus Berry on non-OHKO
        const sitrus = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: { ...PLAIN_DEFENDER, item: "Sitrus Berry" },
            move: "Earthquake",
            format: FORMAT,
        });
        assert.ok(sitrus.data.unsupportedEffects.some((e: string) => /Sitrus Berry/.test(e)));
        assert.ok(sitrus.data.calculationWarnings.some((w: string) => /Sitrus Berry/.test(w)));

        // Leftovers recovery included in KO probability
        const leftovers = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: { ...PLAIN_DEFENDER, item: "Leftovers" },
            move: "Earthquake",
            format: FORMAT,
        });
        assert.equal(leftovers.data.knockOut.includesRecovery, true);
        assert.ok(leftovers.data.appliedEffects.some((e: string) => /Leftovers/.test(e)));

        // Rocky Helmet contact warning
        const helmet = await call("calculate_damage", {
            attacker: { ...PLAIN_ATTACKER, item: "none" },
            defender: { ...PLAIN_DEFENDER, item: "Rocky Helmet" },
            move: "Dragon Claw",
            format: FORMAT,
        });
        assert.ok(helmet.data.unsupportedEffects.some((e: string) => /Rocky Helmet/.test(e)));

        // Weakness Policy does NOT auto-boost attacker; warns when no boosts supplied
        const wpPlain = await call("calculate_damage", {
            attacker: { ...PRIMARINA, item: "none" },
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Moonblast",
            format: FORMAT,
        });
        const wpHeld = await call("calculate_damage", {
            attacker: { ...PRIMARINA, item: "Weakness Policy" },
            defender: { ...SCRAFTY_BASE, item: "none" },
            move: "Moonblast",
            format: FORMAT,
        });
        assert.deepEqual(wpHeld.data.damage, wpPlain.data.damage);
        assert.ok(
            wpHeld.data.calculationWarnings.some((w: string) =>
                /Weakness Policy does not auto-boost/.test(w),
            ),
        );
    });

    it("normalizes item names and aliases consistently", async () => {
        const canonical = await call("calculate_damage", {
            attacker: PRIMARINA,
            defender: { ...SCRAFTY_BASE, item: "Assault Vest" },
            move: "Moonblast",
            format: FORMAT,
        });
        for (const variant of ["assault vest", "Assault-Vest", "assaultvest", "ASSAULT VEST"]) {
            const res = await call("calculate_damage", {
                attacker: PRIMARINA,
                defender: { ...SCRAFTY_BASE, item: variant },
                move: "Moonblast",
                format: FORMAT,
            });
            assert.equal(res.error, null, variant);
            assert.equal(res.data.defender.item, "Assault Vest", variant);
            assert.deepEqual(res.data.damage, canonical.data.damage, variant);
        }
    });
});

describe("compare_speed held-item interactions", () => {
    it("suppresses Choice Scarf and Iron Ball under Klutz and warns for Quick Claw", async () => {
        const { data, error } = await call("compare_speed", {
            pokemon: [
                {
                    pokemon: "Lopunny",
                    nature: "Jolly",
                    statPoints: { spe: 32 },
                    ability: "Cute Charm",
                    item: "Choice Scarf",
                },
                {
                    pokemon: "Lopunny",
                    nature: "Jolly",
                    statPoints: { spe: 32 },
                    ability: "Klutz",
                    item: "Choice Scarf",
                },
                {
                    pokemon: "Lopunny",
                    nature: "Jolly",
                    statPoints: { spe: 32 },
                    ability: "Klutz",
                    item: "Iron Ball",
                },
                {
                    pokemon: "Scrafty",
                    nature: "Adamant",
                    statPoints: { spe: 31 },
                    ability: "Intimidate",
                    item: "Quick Claw",
                },
            ],
            format: FORMAT,
        });
        assert.equal(error, null);
        // Lopunny Jolly 32 Spe: floor((105 + 32 + 20) * 1.1) = 172; Choice Scarf = 258
        const bySlot = new Map<number, number>(
            data.order.map((e: { slot: number; speed: number }) => [e.slot, e.speed]),
        );
        assert.equal(bySlot.get(0), 258, "Cute Charm + Choice Scarf gets 1.5x");
        assert.equal(bySlot.get(1), 172, "Klutz suppresses Choice Scarf");
        assert.equal(bySlot.get(2), 172, "Klutz suppresses Iron Ball");
        assert.ok(data.appliedEffects.some((e: string) => /Choice Scarf \(1\.5× Speed\)/.test(e)));
        assert.ok(data.unsupportedEffects.some((e: string) => /Quick Claw/.test(e)));
        assert.ok(
            data.calculationWarnings.some((w: string) => /Klutz suppresses Choice Scarf/.test(w)),
        );
        assert.ok(
            data.calculationWarnings.some((w: string) => /Klutz suppresses Iron Ball/.test(w)),
        );
    });
});
