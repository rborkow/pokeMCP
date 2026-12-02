import { render } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import type { RecalcResult } from "../../shared/serverTool.js";
import {
    buildArguments,
    type Controls,
    deviations,
    percent,
    readControls,
    setDifferences,
    stagedStats,
    summarize,
} from "./controls.js";
import { DamageCalc, DamageCard } from "./DamageCalc.js";
import { DAMAGE_CALC_FIXTURE, DAMAGE_CALC_IMMUNE_FIXTURE, DAMAGE_CALC_INPUT } from "./fixture.js";
import { CalcSession } from "./session.js";
import { type DamageCalcData, isDamageCalcData } from "./types.js";

const EARTHQUAKE = { name: "Earthquake", category: "Physical" };
const clone = (): DamageCalcData => structuredClone(DAMAGE_CALC_FIXTURE);
const original = () => readControls(DAMAGE_CALC_INPUT, EARTHQUAKE) as Controls;
const withToggle = (controls: Controls, key: keyof Controls["toggles"], on = true): Controls => ({
    ...controls,
    toggles: { ...controls.toggles, [key]: on },
});
/** A result that differs from the fixture, as a recalculation would return. */
const recalculated = (minPercent: number, maxPercent: number, text: string): DamageCalcData => ({
    ...clone(),
    damage: { min: 80, max: 96, minPercent, maxPercent, defenderHp: 207 },
    knockOut: { hits: 3, chancePercent: 100, text },
});

/** A fake `recalculate` whose calls resolve when the test says so. */
function fakeTool() {
    const calls: {
        args: Record<string, unknown>;
        resolve: (result: RecalcResult<DamageCalcData>) => void;
    }[] = [];
    const recalculate = (args: Record<string, unknown>) =>
        new Promise<RecalcResult<DamageCalcData>>((resolve) => calls.push({ args, resolve }));
    return { calls, recalculate };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function session(input: Record<string, unknown> | null = DAMAGE_CALC_INPUT) {
    const tool = fakeTool();
    const told: string[] = [];
    const calc = new CalcSession({
        data: DAMAGE_CALC_FIXTURE,
        input,
        recalculate: tool.recalculate,
        tellModel: (summary) => told.push(summary),
    });
    return { calc, told, ...tool };
}

describe("isDamageCalcData", () => {
    it("accepts a real result and the no-damage shape", () => {
        expect(isDamageCalcData(DAMAGE_CALC_FIXTURE)).toBe(true);
        expect(isDamageCalcData(DAMAGE_CALC_IMMUNE_FIXTURE)).toBe(true);
    });

    it("rejects anything the card could not render", () => {
        expect(isDamageCalcData(null)).toBe(false);
        expect(isDamageCalcData("damage")).toBe(false);
        expect(isDamageCalcData([])).toBe(false);
        expect(isDamageCalcData({})).toBe(false);
        expect(isDamageCalcData({ error: "Pokémon not found" })).toBe(false);
    });

    it("rejects nested shapes that would throw or misdraw mid-render", () => {
        const mutations: ((d: any) => void)[] = [
            (d) => {
                d.attacker = null;
            },
            (d) => {
                d.defender.statPoints = { hp: 32 };
            },
            (d) => {
                d.defender.stats.def = "140";
            },
            (d) => {
                d.attacker.item = 7;
            },
            (d) => {
                d.attacker.boosts = { atk: "2" };
            },
            (d) => {
                d.attacker.boosts = [1];
            },
            (d) => {
                d.move = "Earthquake";
            },
            (d) => {
                delete d.move.category;
            },
            (d) => {
                d.damage.defenderHp = 0;
            },
            (d) => {
                d.damage.maxPercent = Number.NaN;
            },
            (d) => {
                d.damage.min = -5;
            },
            (d) => {
                d.damage.min = d.damage.max + 1;
            },
            (d) => {
                d.knockOut = "guaranteed 2HKO";
            },
            (d) => {
                d.knockOut = { hits: 2, chancePercent: 100 };
            },
            (d) => {
                d.noDamageReason = { text: "immune" };
            },
            (d) => {
                d.conditions = "Sand weather";
            },
            (d) => {
                d.formatName = { name: "Reg M-C" };
            },
            (d) => {
                d.format = 3;
            },
            (d) => {
                d.attacker.status = ["burn"];
            },
            (d) => {
                d.move.name = null;
            },
            (d) => {
                d.assumptions = [null];
            },
            (d) => {
                delete d.description;
            },
        ];
        for (const mutate of mutations) {
            const data = clone() as any;
            mutate(data);
            expect(isDamageCalcData(data), mutate.toString()).toBe(false);
        }
    });
});

describe("the card", () => {
    const html = render(<DamageCalc data={DAMAGE_CALC_FIXTURE} />);

    it("names the calculation and the move", () => {
        expect(html).toContain("Garchomp's Earthquake");
        expect(html).toContain("Kingambit</h1>");
        expect(html).toContain("Ground type · Physical · 100 base power · Pokémon Champions");
    });

    it("leads with the knock-out in words and the range cut like the calc line", () => {
        expect(html).toContain('<p class="dc-verdict">Guaranteed 2HKO</p>');
        // 57.97 and 69.57 read 57.9 and 69.5, matching the description below them.
        expect(html).toContain("57.9–69.5%");
        expect(html).toContain("57.9 - 69.5%");
    });

    it("draws the HP band from the damage range and says it in words", () => {
        // 30.43% left for sure, 11.6% on the roll, 57.97% lost for sure.
        expect(html).toMatch(/dc-seg-left" style="width:\s?30\.4\d*%/);
        expect(html).toMatch(/dc-seg-roll" style="width:\s?11\.5\d*%/);
        expect(html).toMatch(/dc-seg-lost" style="width:\s?57\.97%/);
        expect(html).toContain("120–144 of 207 HP");
        expect(html).toContain("Kingambit is left with 63–87 HP from full.");
        expect(html).toContain("One use of the move takes 120–144 of 207 HP (57.9–69.5%). Kingambit is left");
        expect(html).toContain("Depends on the damage roll");
    });

    it("never draws past the bar on an overkill", () => {
        const data = clone();
        data.damage = { min: 230, max: 272, minPercent: 111.11, maxPercent: 131.4, defenderHp: 207 };
        data.knockOut = { hits: 1, chancePercent: 100, text: "guaranteed OHKO" };
        const overkill = render(<DamageCalc data={data} />);
        expect(overkill).toMatch(/dc-seg-lost" style="width:\s?100%/);
        expect(overkill).not.toContain("dc-seg-left\" style");
        expect(overkill).not.toContain("dc-seg-roll\" style");
        expect(overkill).toContain("Kingambit is knocked out from full HP.");
    });

    it("shows both sets, the conditions and every assumption", () => {
        expect(html).toContain("Adamant, 2 HP / 32 Atk / 32 Spe");
        expect(html).toContain("Rough Skin");
        expect(html).toContain("Chople Berry");
        expect(html).toContain('<span class="dc-stat-used">Atk 200</span>');
        expect(html).toContain('<span class="dc-stat-used">Def 140</span>');
        expect(html).toContain("Sand weather");
        expect(html).toContain("What this assumed (8)");
        expect(html).toContain("6 filled in because the call left them out");
        for (const line of DAMAGE_CALC_FIXTURE.assumptions) {
            expect(html).toContain(line);
        }
        // Collapsed until asked for.
        expect(html).toContain('<details class="dc-assumptions">');
    });

    it("shows stat stages, status and a missing item", () => {
        const data = clone();
        data.attacker.boosts = { atk: 2, spe: -1 };
        data.attacker.status = "burn";
        data.defender.item = null;
        data.conditions = [];
        const out = render(<DamageCalc data={data} />);
        expect(out).toContain("+2 Atk, -1 Spe");
        expect(out).toContain("Burn");
        expect(out).toContain("No item");
        expect(out).toContain("<dt>Conditions</dt><dd>None</dd>");
    });

    it("handles a move that deals no damage", () => {
        const immune = render(<DamageCalc data={DAMAGE_CALC_IMMUNE_FIXTURE} />);
        expect(immune).toContain('<p class="dc-verdict">No damage</p>');
        expect(immune).toContain("Corviknight is immune to Ground-type moves.");
        expect(immune).toContain("Corviknight keeps all 205 HP.");
        expect(immune).toMatch(/dc-seg-left" style="width:\s?100%/);
        expect(immune).not.toContain("dc-percent");
        expect(immune).not.toContain("dc-legend");
        expect(immune).not.toContain("NaN");
        expect(immune).not.toContain("undefined");
    });
});

describe("read-only and interactive", () => {
    const controlsIn = (html: string) => html.includes("dc-controls");

    it("is complete and has no controls without recalculate or without the input", () => {
        const tool = fakeTool();
        const noTool = render(<DamageCalc data={DAMAGE_CALC_FIXTURE} input={DAMAGE_CALC_INPUT} />);
        const noInput = render(
            <DamageCalc data={DAMAGE_CALC_FIXTURE} input={null} recalculate={tool.recalculate} />,
        );
        for (const html of [noTool, noInput]) {
            expect(controlsIn(html)).toBe(false);
            expect(html).not.toContain("<button");
            expect(html).not.toContain("<select");
            expect(html).toContain("Guaranteed 2HKO");
            expect(html).toContain("ask in the chat");
        }
    });

    it("stays read-only when the arguments can't be rebuilt into a call", () => {
        const tool = fakeTool();
        for (const input of [{}, { attacker: "Garchomp", defender: {}, move: "Earthquake" }, { attacker: {}, defender: {} }, { attacker: {}, defender: {}, move: "Earthquake", field: "sand" }]) {
            const html = render(
                <DamageCalc data={DAMAGE_CALC_FIXTURE} input={input} recalculate={tool.recalculate} />,
            );
            expect(controlsIn(html)).toBe(false);
        }
    });

    it("starts the controls from the original call", () => {
        const tool = fakeTool();
        const input = {
            ...DAMAGE_CALC_INPUT,
            attacker: { pokemon: "Garchomp", boosts: { atk: 2, spe: 1 } },
            defender: { pokemon: "Kingambit", boosts: { def: -1 } },
            field: { weather: "sand", terrain: "grassy", reflect: true, criticalHit: false },
        };
        const html = render(
            <DamageCalc data={DAMAGE_CALC_FIXTURE} input={input} recalculate={tool.recalculate} />,
        );
        expect(controlsIn(html)).toBe(true);
        expect(html).toMatch(/<option selected value="sand">Sand<\/option>/);
        expect(html).toMatch(/<option selected value="grassy">Grassy<\/option>/);
        expect(html).toMatch(/aria-pressed="true"[^>]*>.{0,80}Reflect</);
        expect(html).toMatch(/aria-pressed="false"[^>]*>.{0,80}Critical hit</);
        expect(html).toContain(`aria-label="Garchomp's Atk stage: +2"`);
        expect(html).toContain(`aria-label="Kingambit's Def stage: -1"`);
        expect(html).toContain("Single target (spread moves only)");
        expect(html).toContain("Showing the original calculation.");
        expect(tool.calls).toHaveLength(0);
    });

    it("offers the special stats for a special move and no stages for a status move", () => {
        expect(readControls({ attacker: { boosts: { atk: 1, spa: 3 } }, defender: { boosts: { spd: -2 } }, move: "x" }, { name: "Flamethrower", category: "Special" })).toMatchObject({ attackStage: 3, defenceStage: -2 });
        const tool = fakeTool();
        const data = clone();
        data.move = { name: "Flamethrower", type: "Fire", category: "Special", basePower: 90 };
        const special = render(
            <DamageCalc data={data} input={DAMAGE_CALC_INPUT} recalculate={tool.recalculate} />,
        );
        expect(special).toContain("Garchomp's SpA stage");
        expect(special).toContain("Kingambit's SpD stage");
        data.move = { name: "Protect", type: "Normal", category: "Status", basePower: 0 };
        const status = render(
            <DamageCalc data={data} input={DAMAGE_CALC_INPUT} recalculate={tool.recalculate} />,
        );
        expect(status).not.toContain("dc-stepper");
        expect(status).not.toContain("base power");
    });

    it("says in words when it is recalculating, changed, or failed", () => {
        const base = {
            data: DAMAGE_CALC_FIXTURE,
            controls: withToggle(original(), "reflect"),
            changes: ["Reflect on"],
            setNotes: [],
            pending: false,
            error: null,
            onChange: () => {},
            onReset: () => {},
        };
        expect(render(<DamageCard {...base} />)).toContain("Changed from the original: Reflect on.");
        const pending = render(<DamageCard {...base} pending />);
        expect(pending).toContain("Recalculating…");
        expect(pending).toContain('aria-busy="true"');
        const failed = render(<DamageCard {...base} changes={[]} error="Too many requests." />);
        expect(failed).toMatch(/role="alert".*Too many requests\. The card still shows the last result\./);
        expect(failed).toContain("Guaranteed 2HKO");
    });
});

describe("recalculation arguments", () => {
    it("sends the whole original call with the changed field option merged in", () => {
        const { calc, calls } = session();
        calc.change(withToggle(original(), "reflect"));
        expect(calls).toHaveLength(1);
        expect(calls[0].args).toEqual({
            attacker: { pokemon: "Garchomp" },
            defender: { pokemon: "Kingambit" },
            move: "Earthquake",
            field: { weather: "sand", reflect: true },
        });
        expect(calc.state.pending).toBe(true);
    });

    it("keeps every other argument: format, set details and other stat stages", () => {
        const input = {
            attacker: { pokemon: "Garchomp", nature: "Jolly", item: "none", boosts: { spe: 1 } },
            defender: { pokemon: "Kingambit", status: "burn", boosts: { def: 1, spd: 2 } },
            move: "Earthquake",
            format: "champions-regmb",
            field: { terrain: "grassy", helpingHand: true, friendGuard: false },
        };
        const start = readControls(input, EARTHQUAKE) as Controls;
        expect(start).toMatchObject({ weather: null, terrain: "grassy", attackStage: 0, defenceStage: 1 });
        const next: Controls = {
            ...withToggle(withToggle(start, "helpingHand", false), "singleTarget"),
            weather: "rain",
            terrain: null,
            attackStage: 2,
            defenceStage: 0,
        };
        expect(buildArguments(input, next, EARTHQUAKE)).toEqual({
            attacker: { pokemon: "Garchomp", nature: "Jolly", item: "none", boosts: { spe: 1, atk: 2 } },
            defender: { pokemon: "Kingambit", status: "burn", boosts: { spd: 2 } },
            move: "Earthquake",
            format: "champions-regmb",
            field: { weather: "rain", singleTarget: true },
        });
        // Nothing the strict schemas would reject: an option that is off is left out.
        const sent = buildArguments(input, next, EARTHQUAKE);
        expect(JSON.stringify([sent.field, sent.attacker, sent.defender])).not.toMatch(
            /null|false|"terrain"|"helpingHand"|"def"/,
        );
    });

    it("leaves out `field` and `boosts` when nothing is set, and never edits the input", () => {
        const input = { attacker: { pokemon: "Garchomp" }, defender: { pokemon: "Kingambit" }, move: "Earthquake" };
        const frozen = structuredClone(input);
        const start = readControls(input, EARTHQUAKE) as Controls;
        expect(buildArguments(input, start, EARTHQUAKE)).toEqual(input);
        expect(buildArguments(input, { ...start, defenceStage: -6 }, EARTHQUAKE)).toEqual({
            ...input,
            defender: { pokemon: "Kingambit", boosts: { def: -6 } },
        });
        expect(input).toEqual(frozen);
    });
});

describe("the session", () => {
    it("shows a recalculation and tells the model what the user sees", async () => {
        const { calc, calls, told } = session();
        calc.change(withToggle(original(), "reflect"));
        calls[0].resolve({ ok: true, data: recalculated(38.65, 46.38, "guaranteed 3HKO") });
        await settled();
        expect(calc.state).toMatchObject({ pending: false, error: null, changes: ["Reflect on"] });
        expect(calc.state.data.knockOut?.text).toBe("guaranteed 3HKO");
        expect(told).toEqual([
            "In the damage calculator the user changed the conditions (Reflect on): Garchomp's " +
                "Earthquake now does 38.65–46.38% to Kingambit (guaranteed 3HKO). Everything else is " +
                "unchanged from the original call.",
        ]);
    });

    it("names every current change in each note, not only the latest", async () => {
        const { calc, calls, told } = session();
        let controls = withToggle(original(), "reflect");
        calc.change(controls);
        calls[0].resolve({ ok: true, data: recalculated(38.65, 46.38, "guaranteed 3HKO") });
        await settled();
        controls = { ...controls, weather: null, terrain: "grassy", attackStage: 1, defenceStage: -2 };
        calc.change(controls);
        expect(calls[1].args).toEqual({
            attacker: { pokemon: "Garchomp", boosts: { atk: 1 } },
            defender: { pokemon: "Kingambit", boosts: { def: -2 } },
            move: "Earthquake",
            field: { terrain: "grassy", reflect: true },
        });
        calls[1].resolve({ ok: true, data: recalculated(50.2, 59.9, "99.6% chance to 2HKO") });
        await settled();
        expect(told).toHaveLength(2);
        expect(told[1]).toBe(
            "In the damage calculator the user changed the conditions (weather cleared (was sand); " +
                "terrain set to grassy; Reflect on; Garchomp at +1 Atk (was +0); Kingambit at -2 Def " +
                "(was +0)): Garchomp's Earthquake now does 50.2–59.9% to Kingambit (99.6% chance to " +
                "2HKO). Everything else is unchanged from the original call.",
        );
    });

    it("runs one call at a time and ignores a response the user has moved past", async () => {
        const { calc, calls, told } = session();
        const first = withToggle(original(), "reflect");
        const second = withToggle(first, "helpingHand");
        calc.change(first);
        calc.change(second);
        // Serialized: the second change waits for the first call.
        expect(calls).toHaveLength(1);
        calls[0].resolve({ ok: true, data: recalculated(38.65, 46.38, "guaranteed 3HKO") });
        await settled();
        // The stale result never reaches the card or the model.
        expect(calc.state.data).toBe(DAMAGE_CALC_FIXTURE);
        expect(calc.state.pending).toBe(true);
        expect(told).toEqual([]);
        expect(calls).toHaveLength(2);
        expect(calls[1].args.field).toEqual({ weather: "sand", reflect: true, helpingHand: true });
        calls[1].resolve({ ok: true, data: recalculated(57.97, 69.57, "guaranteed 2HKO") });
        await settled();
        expect(calc.state.pending).toBe(false);
        expect(calc.state.changes).toEqual(["Reflect on", "Helping Hand on"]);
        expect(told).toHaveLength(1);
        expect(told[0]).toContain("(Reflect on; Helping Hand on)");
    });

    it("keeps the last good result and puts the controls back when a call fails", async () => {
        const { calc, calls, told } = session();
        const reflect = withToggle(original(), "reflect");
        calc.change(reflect);
        const good = recalculated(38.65, 46.38, "guaranteed 3HKO");
        calls[0].resolve({ ok: true, data: good });
        await settled();
        calc.change(withToggle(reflect, "criticalHit"));
        calls[1].resolve({ ok: false, message: "Too many requests. Try again shortly." });
        await settled();
        expect(calc.state.data).toBe(good);
        expect(calc.state.error).toBe("Too many requests. Try again shortly.");
        expect(calc.state.controls).toEqual(reflect);
        expect(calc.state.changes).toEqual(["Reflect on"]);
        expect(calc.state.pending).toBe(false);
        expect(told).toHaveLength(1);
        // The next change clears the message.
        calc.change(withToggle(reflect, "friendGuard"));
        expect(calc.state.error).toBeNull();
    });

    it("treats a thrown call as a failure instead of waiting forever", async () => {
        const told: string[] = [];
        const calc = new CalcSession({
            data: DAMAGE_CALC_FIXTURE,
            input: DAMAGE_CALC_INPUT,
            recalculate: () => Promise.reject(new Error("boom")),
            tellModel: (summary) => told.push(summary),
        });
        calc.change(withToggle(original(), "reflect"));
        await settled();
        expect(calc.state).toMatchObject({ pending: false, error: "That recalculation failed." });
        expect(calc.state.data).toBe(DAMAGE_CALC_FIXTURE);
        expect(told).toEqual([]);
    });

    it("resets to the original without a call, and tells the model so", async () => {
        const { calc, calls, told } = session();
        calc.change(withToggle(original(), "reflect"));
        calls[0].resolve({ ok: true, data: recalculated(38.65, 46.38, "guaranteed 3HKO") });
        await settled();
        calc.reset();
        expect(calls).toHaveLength(1);
        expect(calc.state).toMatchObject({ data: DAMAGE_CALC_FIXTURE, changes: [], pending: false });
        expect(calc.state.controls).toEqual(original());
        expect(told[1]).toBe(
            "In the damage calculator the user undid their changes, so it shows the original call " +
                "again: Garchomp's Earthquake does 57.97–69.57% to Kingambit (guaranteed 2HKO).",
        );
    });

    it("drops a response that lands after a reset", async () => {
        const { calc, calls, told } = session();
        calc.change(withToggle(original(), "reflect"));
        calc.reset();
        expect(calc.state.pending).toBe(false);
        calls[0].resolve({ ok: true, data: recalculated(38.65, 46.38, "guaranteed 3HKO") });
        await settled();
        expect(calc.state.data).toBe(DAMAGE_CALC_FIXTURE);
        // The model was never told about a change, so there is nothing to take back.
        expect(told).toEqual([]);
        expect(calls).toHaveLength(1);
    });

    it("drops a response for a retired session", async () => {
        const { calc, calls, told } = session();
        let redraws = 0;
        const unsubscribe = calc.subscribe(() => redraws++);
        calc.change(withToggle(original(), "reflect"));
        const before = redraws;
        unsubscribe();
        calls[0].resolve({ ok: true, data: recalculated(38.65, 46.38, "guaranteed 3HKO") });
        await settled();
        expect(redraws).toBe(before);
        expect(told).toEqual([]);
    });

    it("does nothing when read-only", () => {
        const { calc, calls } = session(null);
        expect(calc.state.controls).toBeNull();
        calc.change(withToggle(original(), "reflect"));
        calc.reset();
        expect(calls).toHaveLength(0);
        expect(calc.state.controls).toBeNull();
    });
});

describe("words", () => {
    it("cuts percentages to one decimal without float drift", () => {
        expect(percent(57.97)).toBe("57.9");
        expect(percent(58.3)).toBe("58.3");
        expect(percent(100)).toBe("100.0");
        expect(percent(0.29)).toBe("0.2");
    });

    it("words a change back towards an original that had the option on", () => {
        const input = { ...DAMAGE_CALC_INPUT, field: { weather: "sand", reflect: true } };
        const start = readControls(input, EARTHQUAKE) as Controls;
        const now = { ...withToggle(start, "reflect", false), weather: "rain" as const };
        expect(deviations(start, now, DAMAGE_CALC_FIXTURE)).toEqual([
            "weather set to rain (was sand)",
            "Reflect off",
        ]);
    });

    it("summarizes a result with no damage", () => {
        expect(summarize(DAMAGE_CALC_IMMUNE_FIXTURE, ["Helping Hand on"])).toBe(
            "In the damage calculator the user changed the conditions (Helping Hand on): Garchomp's " +
                "Earthquake now does no damage to Corviknight (Corviknight is immune to Ground-type " +
                "moves). Everything else is unchanged from the original call.",
        );
    });
});

describe("hostile text", () => {
    it("renders names and messages from the result as text, never markup", () => {
        const img = "<img src=x onerror=alert(1)>";
        const script = "<script>x</script>";
        const quote = '"><svg onload=alert(1)>';
        const data = clone();
        Object.assign(data.attacker, { pokemon: img, nature: script, ability: quote, item: img, status: script });
        data.attacker.boosts = { [quote]: 2, atk: 1 };
        Object.assign(data.defender, { pokemon: quote, nature: img, ability: script, item: script });
        data.move = { name: script, type: img, category: "Physical", basePower: 100 };
        data.knockOut = { hits: 2, chancePercent: 100, text: img };
        data.description = `${img}${script}`;
        data.conditions = [script, quote];
        data.assumptions = [img, script, quote];
        data.formatName = script;
        expect(isDamageCalcData(data)).toBe(true);

        const immune = structuredClone(data);
        delete immune.knockOut;
        immune.damage = { min: 0, max: 0, minPercent: 0, maxPercent: 0, defenderHp: 207 };
        immune.noDamageReason = `${img}${quote}`;

        const controls = original();
        const interactive = {
            controls,
            changes: deviations(controls, { ...controls, attackStage: 1, defenceStage: -1 }, data),
            setNotes: [`${img}${quote}`],
            pending: false,
            error: `${script}${quote}`,
            onChange: () => {},
            onReset: () => {},
        };
        const outputs = [
            render(<DamageCalc data={data} />),
            render(<DamageCalc data={immune} />),
            render(<DamageCard data={data} {...interactive} />),
            render(<DamageCard data={immune} {...interactive} />),
        ];
        for (const html of outputs) {
            expect(html).not.toContain("<img");
            expect(html).not.toContain("<script");
            expect(html).not.toContain("<svg");
            // No attribute is closed early by a quote in a name.
            expect(html).not.toMatch(/"\s*>\s*<svg/);
            expect(html).toContain("&lt;img src=x onerror=alert(1)>");
        }
        // The names reach the control labels (attributes) and the changed line too.
        expect(outputs[2]).toContain(`aria-label="Lower &lt;img src=x onerror=alert(1)>'s Atk stage"`);
        expect(outputs[2]).toContain("&lt;script>x&lt;/script>&quot;>&lt;svg onload=alert(1)>");
    });
});


describe("moves that read unusual stats (from review)", () => {
    const input = (attacker = {}, defender = {}, move = "Body Press") => ({
        attacker: { pokemon: "Garchomp", ...attacker },
        defender: { pokemon: "Kingambit", ...defender },
        move,
    });
    const card = (name: string, category: string, args: Record<string, unknown>) => {
        const data = clone();
        data.move = { name, type: "Fighting", category, basePower: 80 };
        return render(<DamageCalc data={data} input={args} recalculate={fakeTool().recalculate} />);
    };

    it("Body Press attacks with the user's Defense", () => {
        const move = { name: "Body Press", category: "Physical" };
        const args = input({ boosts: { atk: 2, def: 1 } });
        const start = readControls(args, move) as Controls;
        // The Attack stage in the call is not what the stepper shows or changes.
        expect(start).toMatchObject({ attackStage: 1, defenceStage: 0 });
        expect(buildArguments(args, { ...start, attackStage: 3, defenceStage: -1 }, move)).toEqual({
            attacker: { pokemon: "Garchomp", boosts: { atk: 2, def: 3 } },
            defender: { pokemon: "Kingambit", boosts: { def: -1 } },
            move: "Body Press",
        });
        const html = card("Body Press", "Physical", args);
        expect(html).toContain(`aria-label="Garchomp's Def stage: +1"`);
        expect(html).toContain(`aria-label="Kingambit's Def stage: +0"`);
        expect(html).not.toContain("Atk stage");
        // The set cards mark the stats that were read: the attacker's Def, not its Atk.
        expect(html).toContain('<span class="dc-stat-used">Def 115</span>');
        expect(html).not.toContain('<span class="dc-stat-used">Atk 200</span>');
    });

    it("Foul Play attacks with the target's Attack, so both stages go to the defender", () => {
        const move = { name: "Foul Play", category: "Physical" };
        const args = input({ boosts: { atk: 2 } }, { boosts: { atk: 1, spe: -1 } }, "Foul Play");
        const start = readControls(args, move) as Controls;
        expect(start).toMatchObject({ attackStage: 1, defenceStage: 0 });
        const next = { ...start, attackStage: -1, defenceStage: 2 };
        expect(buildArguments(args, next, move)).toEqual({
            attacker: { pokemon: "Garchomp", boosts: { atk: 2 } },
            defender: { pokemon: "Kingambit", boosts: { atk: -1, spe: -1, def: 2 } },
            move: "Foul Play",
        });
        const data = clone();
        data.move = { name: "Foul Play", type: "Dark", category: "Physical", basePower: 95 };
        expect(deviations(start, next, data)).toEqual([
            "Kingambit at -1 Atk (was +1)",
            "Kingambit at +2 Def (was +0)",
        ]);
        const html = card("Foul Play", "Physical", args);
        expect(html).toContain(`aria-label="Kingambit's Atk stage: +1"`);
        expect(html).toContain(`aria-label="Kingambit's Def stage: +0"`);
        expect(html).not.toContain("Garchomp's Atk stage");
        expect(html).toContain('<span class="dc-stat-used">Atk 205</span>');
        expect(html).not.toContain('<span class="dc-stat-used">Atk 200</span>');
    });

    it("Psyshock, Psystrike and Secret Sword are special but hit Defense", () => {
        for (const name of ["Psyshock", "Psystrike", "Secret Sword", "secret-sword"]) {
            expect(stagedStats({ name, category: "Special" })).toEqual({
                attack: { side: "attacker", stat: "spa" },
                defence: "def",
            });
        }
        const move = { name: "Psyshock", category: "Special" };
        const args = input({}, { boosts: { spd: 2 } }, "Psyshock");
        const start = readControls(args, move) as Controls;
        expect(start.defenceStage).toBe(0);
        expect(buildArguments(args, { ...start, attackStage: 1, defenceStage: 1 }, move)).toEqual({
            attacker: { pokemon: "Garchomp", boosts: { spa: 1 } },
            defender: { pokemon: "Kingambit", boosts: { spd: 2, def: 1 } },
            move: "Psyshock",
        });
        const html = card("Psyshock", "Special", args);
        expect(html).toContain("Garchomp's SpA stage");
        expect(html).toContain("Kingambit's Def stage");
        expect(html).toContain('<span class="dc-stat-used">Def 140</span>');
    });

    it("moves that pick their stats in the calculation get their category's usual pair", () => {
        expect(stagedStats({ name: "Photon Geyser", category: "Special" })).toEqual({
            attack: { side: "attacker", stat: "spa" },
            defence: "spd",
        });
        expect(stagedStats({ name: "Shell Side Arm", category: "Special" })?.defence).toBe("spd");
        expect(stagedStats({ name: "Earthquake", category: "Physical" })).toEqual({
            attack: { side: "attacker", stat: "atk" },
            defence: "def",
        });
        expect(stagedStats({ name: "Protect", category: "Status" })).toBeNull();
    });
});

describe("wording that holds for multi-hit moves (from review)", () => {
    it("speaks of one use of the move, never one hit", () => {
        const data = clone();
        data.move = { name: "Population Bomb", type: "Normal", category: "Physical", basePower: 20 };
        data.damage = { min: 100, max: 130, minPercent: 48.31, maxPercent: 62.8, defenderHp: 207 };
        const html = render(<DamageCalc data={data} />);
        expect(html).toContain("One use of the move takes <strong>100–130 of 207 HP</strong>");
        expect(html).toContain("HP after one use of the move. One use of the move takes 100–130 of 207 HP");
        expect(html).not.toMatch(/one hit/i);
        expect(render(<DamageCalc data={DAMAGE_CALC_IMMUNE_FIXTURE} />)).not.toMatch(/one hit/i);
    });
});

describe("the move's type and power as calculated (from review)", () => {
    const subtitle = (data: DamageCalcData) =>
        /class="view-subtitle">([^<]*)</.exec(render(<DamageCalc data={data} />))?.[1];
    const weatherBall = () => {
        const data = clone();
        data.move = { name: "Weather Ball", type: "Normal", category: "Special", basePower: 50 };
        delete data.formatName;
        return data;
    };

    it("shows the type and power the description says were used", () => {
        const data = weatherBall();
        data.description =
            "32+ SpA Pelipper Weather Ball (100 BP Water) vs. 32 HP / 0 SpD Kingambit in Rain: 120-144 (57.9 - 69.5%) -- guaranteed 2HKO";
        expect(subtitle(data)).toBe("Water type in this calculation · Special · 100 base power");
    });

    it("shows a changed power alone", () => {
        const data = clone();
        delete data.formatName;
        data.move = { name: "Facade", type: "Normal", category: "Physical", basePower: 70 };
        data.description = "32+ Atk Guts Ursaluna Facade (140 BP) vs. 32 HP / 0 Def Kingambit: 120-144";
        expect(subtitle(data)).toBe("Normal type · Physical · 140 base power in this calculation");
    });

    it("keeps the result's own values otherwise", () => {
        const data = weatherBall();
        data.description = "32+ SpA Pelipper Weather Ball vs. 32 HP / 0 SpD Kingambit: 60-72";
        expect(subtitle(data)).toBe("Normal type · Special · 50 base power");
        // A bracket elsewhere in the line, or one that is not a power, is not the move's.
        data.description = "32+ SpA Pelipper Weather Ball vs. Kingambit (100 BP Water): 60-72";
        expect(subtitle(data)).toBe("Normal type · Special · 50 base power");
        data.description = "Pelipper Weather Ball (<img src=x> BP) vs. Kingambit: 60-72";
        expect(subtitle(data)).toBe("Normal type · Special · 50 base power");
        // A base power the description repeats unchanged gets no note.
        data.description = "Pelipper Weather Ball (50 BP) vs. Kingambit: 60-72";
        expect(subtitle(data)).toBe("Normal type · Special · 50 base power");
        expect(subtitle(DAMAGE_CALC_FIXTURE)).toContain("Ground type · Physical · 100 base power");
    });

    it("reads a fractional power (second review)", () => {
        const data = clone();
        delete data.formatName;
        data.move = { name: "Knock Off", type: "Dark", category: "Physical", basePower: 65 };
        data.description = "Weavile Knock Off (97.5 BP) vs. Garchomp: 80-95";
        expect(subtitle(data)).toBe("Dark type · Physical · 97.5 base power in this calculation");
    });

    it("names a type an ability changed, which the calc doesn't annotate (second review)", () => {
        const data = clone();
        delete data.formatName;
        data.attacker.ability = "Pixilate";
        data.move = { name: "Hyper Voice", type: "Normal", category: "Special", basePower: 90 };
        data.description = "32+ SpA Pixilate Sylveon Hyper Voice vs. Kingambit: 60-72";
        expect(subtitle(data)).toBe("Fairy type in this calculation · Special · 90 base power");
    });
});

describe("sets filled in differently by a recalculation (from review)", () => {
    const refilled = () => {
        const data = recalculated(38.65, 46.38, "guaranteed 3HKO");
        data.defender.item = "Leftovers";
        return data;
    };

    it("finds nothing when the sets match", () => {
        const same = recalculated(38.65, 46.38, "guaranteed 3HKO");
        same.attacker.boosts = { atk: 1 };
        expect(setDifferences(DAMAGE_CALC_FIXTURE, same)).toEqual([]);
    });

    it("says which set changed and how", () => {
        expect(setDifferences(DAMAGE_CALC_FIXTURE, refilled())).toEqual([
            "Kingambit's set was filled in differently this time: Leftovers instead of Chople Berry",
        ]);
        const data = refilled();
        data.attacker.nature = "Jolly";
        data.attacker.statPoints = { hp: 0, atk: 32, def: 0, spa: 0, spd: 2, spe: 32 };
        data.attacker.ability = "Sand Veil";
        data.defender.item = null;
        expect(setDifferences(DAMAGE_CALC_FIXTURE, data)).toEqual([
            "Garchomp's set was filled in differently this time: Jolly, 32 Atk / 2 SpD / 32 Spe " +
                "instead of Adamant, 2 HP / 32 Atk / 32 Spe; Sand Veil instead of Rough Skin",
            "Kingambit's set was filled in differently this time: no item instead of Chople Berry",
        ]);
    });

    it("tells the model instead of claiming the rest is unchanged, and shows it on the card", async () => {
        const { calc, calls, told } = session();
        calc.change(withToggle(original(), "reflect"));
        calls[0].resolve({ ok: true, data: refilled() });
        await settled();
        expect(told).toEqual([
            "In the damage calculator the user changed the conditions (Reflect on): Garchomp's " +
                "Earthquake now does 38.65–46.38% to Kingambit (guaranteed 3HKO). Kingambit's set was " +
                "filled in differently this time: Leftovers instead of Chople Berry. Nothing else " +
                "differs from the original call.",
        ]);
        expect(told[0]).not.toContain("Everything else is unchanged");
        expect(calc.state.setNotes).toHaveLength(1);
        const html = render(<DamageCard {...calc.state} onChange={() => {}} onReset={() => {}} />);
        expect(html).toMatch(
            /class="dc-notice">.*Kingambit's set was filled in differently this time: Leftovers instead of Chople Berry\./,
        );
        // Back at the original result, the notice goes.
        calc.reset();
        expect(calc.state.setNotes).toEqual([]);
        expect(
            render(<DamageCard {...calc.state} onChange={() => {}} onReset={() => {}} />),
        ).not.toContain("dc-notice");
    });

    it("keeps the claim when the sets match", async () => {
        const { calc, calls, told } = session();
        calc.change(withToggle(original(), "reflect"));
        calls[0].resolve({ ok: true, data: recalculated(38.65, 46.38, "guaranteed 3HKO") });
        await settled();
        expect(told[0]).toContain("Everything else is unchanged from the original call.");
        expect(calc.state.setNotes).toEqual([]);
    });
});
