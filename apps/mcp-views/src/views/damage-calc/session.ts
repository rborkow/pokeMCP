/**
 * One card's recalculation state, outside Preact so the tests can drive it
 * with a fake `recalculate`.
 *
 * Calls run one at a time and the newest change wins: a change made while a
 * call is in flight waits for it, and a response for anything but the
 * controls' current state is dropped. A failed call keeps the last good
 * result and puts the controls back to match it, so the numbers on the card
 * always belong to the controls beside them.
 */
import type { Recalculate, RecalcResult, TellModel } from "../../shared/serverTool.js";
import {
    buildArguments,
    type Controls,
    deviations,
    readControls,
    sameControls,
    setDifferences,
    summarize,
    type ToolArguments,
} from "./controls.js";
import type { DamageCalcData } from "./types.js";

export interface SessionState {
    /** The result on the card: the original, or the last good recalculation. */
    data: DamageCalcData;
    /** The controls as the user set them; null when the card is read-only. */
    controls: Controls | null;
    /** How `controls` differ from the original call, in words. */
    changes: string[];
    /** Where the recalculated sets differ from the original result's, in words. */
    setNotes: string[];
    pending: boolean;
    /** Why the last recalculation failed, until the next change. */
    error: string | null;
}

export interface SessionOptions {
    data: DamageCalcData;
    input?: ToolArguments | null;
    recalculate?: Recalculate<DamageCalcData>;
    tellModel?: TellModel;
}

export class CalcSession {
    state: SessionState;
    private readonly original: Controls | null;
    /** The controls `state.data` was calculated with. */
    private applied: Controls | null;
    private running = false;
    private disposed = false;
    private listener: (() => void) | null = null;

    constructor(private readonly options: SessionOptions) {
        const { data, input, recalculate } = options;
        // Interactive only with both a way to call the tool and the original
        // arguments to call it with.
        this.original = recalculate && input ? readControls(input, data.move) : null;
        this.applied = this.original;
        this.state = { data, controls: this.original, changes: [], setNotes: [], pending: false, error: null };
    }

    /** Call `listener` after each state change; returns the unsubscribe, which also retires the session. */
    subscribe(listener: () => void): () => void {
        this.listener = listener;
        return () => {
            this.listener = null;
            this.disposed = true;
        };
    }

    /** Set the controls to `next` and recalculate if that changes the result. */
    change(next: Controls): void {
        if (!this.original || this.disposed) return;
        this.state = { ...this.state, controls: next, error: null };
        if (sameControls(next, this.original)) {
            // Back at the original call, whose result is already here: no call
            // needed, and any response still in flight is now stale.
            const wasChanged = !this.applied || !sameControls(this.applied, this.original);
            this.settle(this.options.data, this.original);
            if (wasChanged) this.options.tellModel?.(summarize(this.state.data, []));
        }
        this.update({});
        void this.pump();
    }

    reset(): void {
        if (this.original) this.change(this.original);
    }

    private settle(data: DamageCalcData, controls: Controls): void {
        this.applied = controls;
        this.state = { ...this.state, data, setNotes: setDifferences(this.options.data, data) };
    }

    private update(patch: Partial<SessionState>): void {
        const controls = "controls" in patch ? (patch.controls ?? null) : this.state.controls;
        this.state = {
            ...this.state,
            ...patch,
            changes:
                this.original && controls
                    ? deviations(this.original, controls, this.options.data)
                    : [],
            pending:
                !!controls && !!this.applied && !sameControls(controls, this.applied),
        };
        if (!this.disposed) this.listener?.();
    }

    private async pump(): Promise<void> {
        const { recalculate, input, tellModel } = this.options;
        if (this.running || !recalculate || !input || !this.original) return;
        this.running = true;
        try {
            while (
                !this.disposed &&
                this.state.controls &&
                this.applied &&
                !sameControls(this.state.controls, this.applied)
            ) {
                const target = this.state.controls;
                const args = buildArguments(input, target, this.options.data.move);
                const result = await recalculate(args).catch(
                    (): RecalcResult<DamageCalcData> => ({
                        ok: false,
                        message: "That recalculation failed.",
                    }),
                );
                if (this.disposed) return;
                // The user moved on while this ran: drop it and go round again.
                if (!this.state.controls || !sameControls(target, this.state.controls)) continue;
                if (result.ok) {
                    this.settle(result.data, target);
                    this.update({});
                    tellModel?.(summarize(result.data, this.state.changes, this.state.setNotes));
                } else {
                    this.update({ controls: this.applied, error: result.message });
                }
            }
        } finally {
            this.running = false;
        }
    }
}
