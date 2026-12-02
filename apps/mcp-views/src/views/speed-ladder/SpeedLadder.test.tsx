import { render } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import type { RecalcResult } from "../../shared/serverTool.js";
import { SPEED_LADDER_FIXTURE, SPEED_LADDER_INPUT } from "./fixture.js";
import {
    createLadderStore,
    headline,
    isLadderInput,
    type LadderInput,
    moveOrder,
    withTailwindToggled,
} from "./ladder.js";
import { SpeedLadder, SpeedLadderView } from "./SpeedLadder.js";
import { isSpeedLadderData, type SpeedLadderData } from "./types.js";

const clone = (): SpeedLadderData => structuredClone(SPEED_LADDER_FIXTURE);
const input = () => structuredClone(SPEED_LADDER_INPUT) as LadderInput;
/** The names in display order. */
const names = (html: string) =>
    [...html.matchAll(/class="sl-name">([^<]*)</g)].map((match) => match[1]);
const slots = (data: SpeedLadderData, trickRoom: boolean) =>
    moveOrder(data.order, trickRoom).map((entry) => entry.slot);
/** The fixture with Dragonite (slot 3) and Sinistcha (slot 6) tied with Whimsicott (slot 5). */
const tied = (): SpeedLadderData => {
    const data = clone();
    for (const entry of data.order) if ([3, 6].includes(entry.slot)) entry.speed = 184;
    // The server's order for that: a stable sort of request order.
    data.order = moveOrder(data.order, false);
    return data;
};
/** A recalculation the test resolves by hand. */
function deferred() {
    const calls: { args: Record<string, unknown>; resolve: (r: RecalcResult<SpeedLadderData>) => void }[] = [];
    const recalculate = vi.fn(
        (args: Record<string, unknown>) =>
            new Promise<RecalcResult<SpeedLadderData>>((resolve) => calls.push({ args, resolve })),
    );
    return { calls, recalculate };
}
const withSpeed = (slot: number, speed: number): SpeedLadderData => {
    const data = clone();
    for (const entry of data.order) if (entry.slot === slot) entry.speed = speed;
    data.order = moveOrder(data.order, false);
    return data;
};

describe("isSpeedLadderData", () => {
    it("accepts a real result", () => {
        expect(isSpeedLadderData(SPEED_LADDER_FIXTURE)).toBe(true);
    });

    it("rejects anything the ladder could not render", () => {
        expect(isSpeedLadderData(null)).toBe(false);
        expect(isSpeedLadderData("order")).toBe(false);
        expect(isSpeedLadderData({})).toBe(false);
        expect(isSpeedLadderData({ ...clone(), order: [] })).toBe(false);
    });

    it("rejects nested shapes that would throw mid-render", () => {
        const mutations: ((d: any) => void)[] = [
            (d) => {
                d.order[2] = null;
            },
            (d) => {
                d.order[0].conditions = "Tailwind";
            },
            (d) => {
                d.order[1].conditions = [null];
            },
            (d) => {
                d.order[3].speed = "127";
            },
            (d) => {
                d.order[3].speed = Number.NaN;
            },
            (d) => {
                delete d.order[4].slot;
            },
            (d) => {
                d.order[4].slot = d.order[5].slot;
            },
            (d) => {
                d.order[0].item = 7;
            },
            (d) => {
                d.assumptions = [{}];
            },
            (d) => {
                d.conditions = null;
            },
            (d) => {
                d.ties = ["Garchomp"];
            },
            (d) => {
                d.trickRoom = "no";
            },
            (d) => {
                d.formatName = { toString: 0 };
            },
            (d) => {
                d.format = 9;
            },
            (d) => {
                d.order[0].ability = null;
            },
            (d) => {
                d.order[0].nature = {};
            },
            (d) => {
                d.ties = [[1]];
            },
        ];
        for (const mutate of mutations) {
            const data = clone() as any;
            mutate(data);
            expect(isSpeedLadderData(data)).toBe(false);
        }
    });
});

describe("the ladder", () => {
    it("lists the Pokémon in move order with Speed, set and conditions", () => {
        const html = render(<SpeedLadder data={SPEED_LADDER_FIXTURE} />);
        expect(names(html)).toEqual([
            "Sneasler",
            "Garchomp",
            "Whimsicott",
            "Dragonite",
            "Sinistcha",
            "Incineroar",
            "Kingambit",
        ]);
        expect(html).toContain("Sneasler moves first; Kingambit moves last");
        // An ability that can change Speed is named; others are not.
        expect(html).toContain("Adamant · 32 Speed points · White Herb · Unburden<");
        expect(html).toContain("Adamant · 32 Speed points · Choice Scarf<");
        expect(html).toContain("Bold · 1 Speed point · Colbur Berry");
        expect(html).toContain("Tailwind · 172 before modifiers");
        expect(html).toContain("154 before modifiers");
        // Unmodified rows say nothing about modifiers.
        expect(html.match(/before modifiers/g)).toHaveLength(2);
        expect(html).toContain("Assumptions (21)");
        expect(html).not.toContain("Speed tie");
    });

    it("draws each bar in proportion to the fastest", () => {
        const html = render(<SpeedLadder data={SPEED_LADDER_FIXTURE} />);
        // Sneasler: 172 solid and 172 striped of 344. Kingambit: 70 of 344.
        expect(html).toContain('class="sl-bar-stat" style="width:50.0%;"');
        expect(html).toContain('class="sl-bar-gain" style="left:50.0%;width:50.0%;"');
        expect(html).toContain('class="sl-bar-stat" style="width:20.3%;"');
    });

    it("is read-only without a recalculation: no Tailwind buttons, the switch stays", () => {
        const readOnly = render(<SpeedLadder data={SPEED_LADDER_FIXTURE} input={input()} />);
        expect(readOnly).not.toContain("sl-tailwind");
        expect(readOnly).toContain("Trick Room</button>");
        // Arguments that don't line up with the result leave it read-only too.
        const recalculate = vi.fn();
        for (const bad of [null, {}, { pokemon: "Sneasler" }, { pokemon: [{ pokemon: "Sneasler" }] }]) {
            const html = render(
                <SpeedLadder data={SPEED_LADDER_FIXTURE} input={bad} recalculate={recalculate} />,
            );
            expect(html).not.toContain("sl-tailwind");
        }
    });

    it("shows a Tailwind button per row when it can recalculate", () => {
        const html = render(
            <SpeedLadder data={SPEED_LADDER_FIXTURE} input={input()} recalculate={vi.fn()} />,
        );
        expect(html.match(/class="sl-tailwind"/g)).toHaveLength(7);
        expect(html).toMatch(
            /aria-pressed="true" aria-label="Sneasler(&#39;|')s side has Tailwind\.">Tailwind on</,
        );
        expect(html).toMatch(
            /aria-pressed="false" aria-label="Garchomp(&#39;|')s side has Tailwind\.">Tailwind off</,
        );
    });

    it("shows a pending recalculation and an error without losing the ladder", () => {
        const state = {
            data: SPEED_LADDER_FIXTURE,
            trickRoom: false,
            tailwind: [true, true, false, false, false, false, false],
            error: null,
            notice: null,
        };
        const pending = render(
            <SpeedLadderView {...state} pending="Recalculating with Tailwind on for Garchomp…" />,
        );
        expect(pending).toContain("Recalculating with Tailwind on for Garchomp…");
        expect(pending).toContain('aria-busy="true"');
        expect(names(pending)).toHaveLength(7);
        const failed = render(
            <SpeedLadderView {...state} pending={null} error="Garchomp isn't legal here." />,
        );
        expect(failed).toContain('role="alert"');
        expect(failed).toContain("still shows the last result. Garchomp isn't legal here.");
        expect(names(failed)).toHaveLength(7);
    });

    it("renders hostile names as text", () => {
        const data = clone();
        data.order[0].pokemon = "<img src=x onerror=alert(1)>";
        data.order[1].item = "<script>alert(2)</script>";
        data.order[1].nature = "<b>bold</b>";
        data.order[2].conditions = ['<svg onload="alert(3)">'];
        data.conditions = ["<iframe src=//evil>"];
        data.assumptions = ["<script>alert(4)</script>"];
        data.formatName = "<style>*{display:none}</style>";
        const html = render(
            <SpeedLadderView
                data={data}
                trickRoom={false}
                tailwind={data.order.map(() => false)}
                pending="<script>alert(5)</script>"
                error="<img src=x onerror=alert(6)>"
                notice="<script>alert(7)</script>"
            />,
        );
        for (const tag of ["<img", "<script", "<svg", "<iframe", "<style", "<b>"]) {
            expect(html).not.toContain(tag);
        }
        expect(html).toContain("&lt;img src=x onerror=alert(1)>");
        expect(html).toContain("&lt;script>alert(2)&lt;/script>");
        // In an attribute (the Tailwind button's label) the quote and bracket are escaped too.
        expect(html).not.toMatch(/aria-label="[^"]*<img/);
    });
});

describe("Trick Room", () => {
    it("reverses the order when no Speeds are equal", () => {
        const html = render(<SpeedLadder data={SPEED_LADDER_FIXTURE} initialTrickRoom />);
        expect(names(html)).toEqual([
            "Kingambit",
            "Incineroar",
            "Sinistcha",
            "Dragonite",
            "Whimsicott",
            "Garchomp",
            "Sneasler",
        ]);
        expect(html).toContain("Under Trick Room, Kingambit moves first; Sneasler moves last");
        expect(html).toContain("Field: Trick Room");
        // Dragonite is 4th of 7 either way; the other six say where they were.
        expect(html).toContain("6 of 7 change place");
        expect(html.match(/class="sl-was"/g)).toHaveLength(6);
        expect(html).toContain("was 7th");
    });

    it("keeps tied Pokémon in request order in both directions, as the server's stable sort does", () => {
        const data = tied();
        // Tied at 184: slots 3, 5, 6, in request order.
        expect(slots(data, false)).toEqual([0, 1, 3, 5, 6, 4, 2]);
        expect(slots(data, true)).toEqual([2, 4, 3, 5, 6, 1, 0]);
        // The same from a result the server sorted under Trick Room.
        const fromTrickRoom = { ...data, trickRoom: true, order: moveOrder(data.order, true) };
        expect(slots(fromTrickRoom, false)).toEqual([0, 1, 3, 5, 6, 4, 2]);
        expect(slots(fromTrickRoom, true)).toEqual([2, 4, 3, 5, 6, 1, 0]);
    });

    it("starts from the result's own Trick Room and doesn't list it twice", () => {
        const data = clone();
        data.trickRoom = true;
        data.conditions = ["Rain weather", "Trick Room"];
        data.order = moveOrder(data.order, true);
        const html = render(<SpeedLadder data={data} />);
        expect(names(html)[0]).toBe("Kingambit");
        expect(html).toContain("Field: Rain weather, Trick Room<");
        const off = render(<SpeedLadder data={data} initialTrickRoom={false} />);
        expect(names(off)[0]).toBe("Sneasler");
        expect(off).toContain("Field: Rain weather<");
    });

    it("tells the model when the switch changes, and only then", () => {
        const tellModel = vi.fn();
        const store = createLadderStore({ data: SPEED_LADDER_FIXTURE, tellModel });
        store.setTrickRoom(false);
        expect(tellModel).not.toHaveBeenCalled();
        store.setTrickRoom(true);
        expect(store.getState().trickRoom).toBe(true);
        expect(tellModel).toHaveBeenCalledTimes(1);
        expect(tellModel.mock.calls[0][0]).toBe(
            "In the Speed ladder view the user switched Trick Room on: the order, first to move " +
                "first under Trick Room (slowest first), is now Kingambit 70, Incineroar 72, " +
                "Sinistcha 91, Dragonite 127, Whimsicott 184, Garchomp 231, Sneasler 344 (Tailwind).",
        );
    });
});

describe("ties", () => {
    it("marks every tied row and says the order is random", () => {
        const html = render(<SpeedLadder data={tied()} />);
        expect(html.match(/sl-row-tied/g)).toHaveLength(3);
        expect(html).toContain(
            "<strong>Speed tie</strong> with Whimsicott and Sinistcha at 184: which moves first is random each turn.",
        );
    });

    it("puts a tie at either end into the headline", () => {
        const data = clone();
        for (const entry of data.order) if (entry.slot === 1) entry.speed = 344;
        expect(headline(moveOrder(data.order, false), false)).toBe(
            "Sneasler and Garchomp tie to move first; Kingambit moves last",
        );
        expect(headline(moveOrder(data.order, true), true)).toBe(
            "Under Trick Room, Kingambit moves first; Sneasler and Garchomp tie to move last",
        );
        for (const entry of data.order) entry.speed = 100;
        expect(headline(data.order, false)).toBe(
            "All 7 are tied at 100 Speed and move in random order",
        );
        expect(headline(data.order.slice(0, 1), false)).toBe("Sneasler has 100 Speed");
    });

    it("tells two sets of the same Pokémon apart by their place in the request", () => {
        const data = clone();
        for (const entry of data.order) if (entry.slot === 1) entry.pokemon = "Sneasler";
        const html = render(<SpeedLadder data={data} />);
        expect(names(html).slice(0, 2)).toEqual(["Sneasler (entry 1)", "Sneasler (entry 2)"]);
    });
});

describe("Tailwind recalculation", () => {
    it("flips Tailwind for the row's slot and nothing else", () => {
        const original = input();
        // Whimsicott is third on the ladder and sixth in the request.
        const toggled = withTailwindToggled(original, 5);
        expect(toggled.pokemon[5]).toEqual({ pokemon: "Whimsicott", tailwind: true });
        expect(toggled.pokemon.filter((_, index) => index !== 5)).toEqual(
            original.pokemon.filter((_, index) => index !== 5),
        );
        expect(original).toEqual(SPEED_LADDER_INPUT);
        // Sneasler already had it.
        expect(withTailwindToggled(original, 0).pokemon[0]).toEqual({
            pokemon: "Sneasler",
            tailwind: false,
        });
        expect(isLadderInput(toggled, SPEED_LADDER_FIXTURE)).toBe(true);
    });

    it("calls the tool with the whole input, then shows the result and tells the model", async () => {
        const { calls, recalculate } = deferred();
        const tellModel = vi.fn();
        const original = { ...input(), weather: "rain", trickRoom: false };
        const store = createLadderStore({
            data: SPEED_LADDER_FIXTURE,
            input: original,
            recalculate,
            tellModel,
        });
        store.setTrickRoom(true);
        tellModel.mockClear();

        const done = store.toggleTailwind(5);
        expect(recalculate).toHaveBeenCalledTimes(1);
        // The original arguments with one flag changed: Trick Room stays the view's business.
        expect(calls[0].args).toEqual(withTailwindToggled(original, 5));
        expect(store.getState().pending).toBe("Recalculating with Tailwind on for Whimsicott…");
        expect(store.getState().tailwind).toEqual([true, false, false, false, false, true, false]);
        expect(store.getState().data).toBe(SPEED_LADDER_FIXTURE);

        const next = withSpeed(5, 368);
        next.order.find((entry) => entry.slot === 5)?.conditions.push("Tailwind");
        calls[0].resolve({ ok: true, data: next });
        await done;
        expect(store.getState()).toMatchObject({ data: next, pending: null, error: null, trickRoom: true });
        expect(tellModel).toHaveBeenCalledTimes(1);
        expect(tellModel.mock.calls[0][0]).toBe(
            "In the Speed ladder view the user turned on Tailwind for Whimsicott: the order, first " +
                "to move first under Trick Room (slowest first), is now Kingambit 70, Incineroar 72, " +
                "Sinistcha 91, Dragonite 127, Garchomp 231, Sneasler 344 (Tailwind), " +
                "Whimsicott 368 (Tailwind).",
        );
    });

    it("ignores a stale response and keeps both toggles", async () => {
        const { calls, recalculate } = deferred();
        const tellModel = vi.fn();
        const store = createLadderStore({
            data: SPEED_LADDER_FIXTURE,
            input: input(),
            recalculate,
            tellModel,
        });
        const first = store.toggleTailwind(1);
        const second = store.toggleTailwind(2);
        // The second request carries the first toggle too.
        expect((calls[1].args as LadderInput).pokemon.map((p) => Boolean(p.tailwind))).toEqual([
            true, true, true, false, false, false, false,
        ]);
        const newest = withSpeed(2, 140);
        const stale = withSpeed(1, 462);
        calls[1].resolve({ ok: true, data: newest });
        await second;
        // The older request answers last, with an error for good measure.
        calls[0].resolve({ ok: true, data: stale });
        await first;
        expect(store.getState().data).toBe(newest);
        expect(store.getState()).toMatchObject({ pending: null, error: null });
        expect(tellModel).toHaveBeenCalledTimes(1);

        const third = store.toggleTailwind(3);
        const fourth = store.toggleTailwind(4);
        calls[2].resolve({ ok: false, message: "stale failure" });
        await third;
        expect(store.getState().error).toBe(null);
        expect(store.getState().pending).not.toBe(null);
        calls[3].resolve({ ok: true, data: newest });
        await fourth;
        expect(store.getState()).toMatchObject({ pending: null, error: null });
    });

    it("keeps the last good ladder and Tailwind settings when the tool fails", async () => {
        const { calls, recalculate } = deferred();
        const tellModel = vi.fn();
        const store = createLadderStore({
            data: SPEED_LADDER_FIXTURE,
            input: input(),
            recalculate,
            tellModel,
        });
        const done = store.toggleTailwind(1);
        calls[0].resolve({ ok: false, message: "Garchomp isn't legal in this regulation." });
        await done;
        expect(store.getState()).toMatchObject({
            data: SPEED_LADDER_FIXTURE,
            pending: null,
            error: "Garchomp isn't legal in this regulation.",
            tailwind: [true, false, false, false, false, false, false],
        });
        expect(tellModel).not.toHaveBeenCalled();
        // The next toggle starts from the last good arguments, not the failed ones.
        const again = store.toggleTailwind(2);
        expect((calls[1].args as LadderInput).pokemon[1].tailwind).toBeUndefined();
        expect(store.getState().error).toBe(null);
        calls[1].resolve({ ok: true, data: { ...clone(), order: clone().order.slice(0, 3) } });
        await again;
        // A result for a different list is refused.
        expect(store.getState().data).toBe(SPEED_LADDER_FIXTURE);
        expect(store.getState().error).toBe("That recalculation returned a different list.");

        recalculate.mockImplementationOnce(() => Promise.reject(new Error("boom")));
        await store.toggleTailwind(2);
        expect(store.getState().error).toBe("That recalculation failed.");
    });

    it("a retired store neither applies a late response nor tells the model (from review)", async () => {
        const { calls, recalculate } = deferred();
        const tellModel = vi.fn();
        const store = createLadderStore({
            data: SPEED_LADDER_FIXTURE,
            input: input(),
            recalculate,
            tellModel,
        });
        const listener = vi.fn();
        store.subscribe(listener);
        const done = store.toggleTailwind(1);
        listener.mockClear();
        store.dispose();
        calls[0].resolve({ ok: true, data: withSpeed(1, 462) });
        await done;
        expect(tellModel).not.toHaveBeenCalled();
        expect(listener).not.toHaveBeenCalled();
        expect(store.getState().data).toBe(SPEED_LADDER_FIXTURE);
        // Nor does anything else on it reach the model or the server.
        store.setTrickRoom(true);
        await store.toggleTailwind(2);
        expect(tellModel).not.toHaveBeenCalled();
        expect(recalculate).toHaveBeenCalledTimes(1);
    });

    it("says so when a recalculation fills in a different set (from review)", async () => {
        const { calls, recalculate } = deferred();
        const tellModel = vi.fn();
        const store = createLadderStore({
            data: SPEED_LADDER_FIXTURE,
            input: input(),
            recalculate,
            tellModel,
        });
        const next = withSpeed(3, 145);
        for (const entry of next.order) {
            if (entry.slot === 3) Object.assign(entry, { nature: "Jolly", speedStatPoints: 32, item: null });
        }
        const done = store.toggleTailwind(1);
        calls[0].resolve({ ok: true, data: next });
        await done;
        const notice =
            "The recalculation filled in a different set than the original result for Dragonite (now Jolly, 32 Speed points, no item), from current usage statistics.";
        expect(store.getState().notice).toBe(notice);
        expect(tellModel.mock.calls[0][0]).toMatch(/^In the Speed ladder view the user turned on Tailwind for Garchomp: /);
        expect(tellModel.mock.calls[0][0].endsWith(` ${notice}`)).toBe(true);
        expect(render(<SpeedLadderView {...store.getState()} />)).toContain(notice);

        // The refilled set is still on screen while the next call runs, and after
        // it returns the same set again, so the notice stays (compared with the
        // original result, not the previous response).
        const again = store.toggleTailwind(1);
        expect(store.getState().notice).toBe(notice);
        calls[1].resolve({ ok: true, data: next });
        await again;
        expect(store.getState().notice).toBe(notice);
        expect(tellModel.mock.calls[1][0]).toContain("different set");

        // A failed call keeps the refilled ladder, and with it the notice.
        const failed = store.toggleTailwind(1);
        calls[2].resolve({ ok: false, message: "That recalculation failed." });
        await failed;
        expect(store.getState().notice).toBe(notice);

        // Once a response matches the original sets, the notice goes.
        const back = store.toggleTailwind(1);
        calls[3].resolve({ ok: true, data: withSpeed(3, 127) });
        await back;
        expect(store.getState().notice).toBe(null);
        expect(tellModel.mock.calls.at(-1)?.[0]).not.toContain("different set");
    });

    it("names a changed ability that doesn't affect Speed (from review)", async () => {
        const { calls, recalculate } = deferred();
        const store = createLadderStore({
            data: SPEED_LADDER_FIXTURE,
            input: input(),
            recalculate,
            tellModel: vi.fn(),
        });
        const next = withSpeed(3, 127);
        for (const entry of next.order) {
            if (entry.slot === 3) Object.assign(entry, { ability: "Multiscale" });
        }
        const done = store.toggleTailwind(1);
        calls[0].resolve({ ok: true, data: next });
        await done;
        expect(store.getState().notice).toContain("Dragonite (now Adamant, 27 Speed points, Life Orb, Multiscale)");
    });

    it("needs a named Pokémon in every slot of the arguments (from review)", () => {
        const bad = input();
        bad.pokemon[2] = { item: "Choice Scarf" };
        expect(isLadderInput(bad, SPEED_LADDER_FIXTURE)).toBe(false);
        bad.pokemon[2] = { pokemon: 7 };
        expect(isLadderInput(bad, SPEED_LADDER_FIXTURE)).toBe(false);
        expect(isLadderInput(input(), SPEED_LADDER_FIXTURE)).toBe(true);
    });

    it("does nothing when read-only", async () => {
        const store = createLadderStore({ data: SPEED_LADDER_FIXTURE, input: input() });
        await store.toggleTailwind(1);
        expect(store.getState()).toMatchObject({ tailwind: null, pending: null, error: null });
    });
});
