/**
 * Recalculation for interactive views: call the view's own public tool again
 * through the host with one input changed, then tell the model what the user
 * now sees so its next reply matches the view.
 *
 * Components never touch the host connection. main.tsx builds a `Recalculate`
 * function from it and passes it down; the preview page and tests pass a
 * fake or nothing. With nothing, a component renders read-only.
 */
import type { HostConnection } from "./host.js";

export type RecalcResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** Call the view's tool with these arguments. */
export type Recalculate<T> = (args: Record<string, unknown>) => Promise<RecalcResult<T>>;

/** Tell the model, in one or two sentences, what the user changed and what it shows now. */
export type TellModel = (summary: string) => void;

/** Whether this host lets a view call server tools. */
export function canCallTools(app: HostConnection): boolean {
    return Boolean(app.getHostCapabilities()?.serverTools);
}

/**
 * A `Recalculate` for one tool, or undefined when the host can't call tools.
 * `isValid` is the view's shape check, so a malformed result never reaches
 * the component.
 */
export function makeRecalculate<T>(
    app: HostConnection,
    tool: string,
    isValid: (value: unknown) => value is T,
): Recalculate<T> | undefined {
    if (!canCallTools(app)) return undefined;
    return async (args) => {
        try {
            const result = await app.callServerTool({ name: tool, arguments: args });
            if (result.isError) {
                // The tool's own error text is written for the user and free of
                // internals (src/connector rules), so it is safe to show.
                const text = result.content?.find((block) => block.type === "text");
                return {
                    ok: false,
                    message:
                        text && "text" in text && typeof text.text === "string"
                            ? text.text
                            : "That recalculation failed.",
                };
            }
            if (!isValid(result.structuredContent)) {
                return { ok: false, message: "That recalculation returned nothing to show." };
            }
            return { ok: true, data: result.structuredContent };
        } catch {
            return { ok: false, message: "The chat couldn't run that recalculation." };
        }
    };
}

/**
 * A `TellModel` that updates the model's context, or a no-op on hosts that
 * don't support it. Each call replaces the previous update, so the summary
 * must stand on its own.
 */
export function makeTellModel(app: HostConnection): TellModel {
    // The host lists the content types it accepts; these notes are text.
    if (!app.getHostCapabilities()?.updateModelContext?.text) return () => {};
    return (summary) => {
        app.updateModelContext({ content: [{ type: "text", text: summary }] }).catch((error) =>
            console.error(error),
        );
    };
}
