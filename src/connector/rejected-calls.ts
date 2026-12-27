/**
 * Tool calls the MCP SDK answers with an error by itself, so that they count as
 * failures in usage reports. The SDK checks arguments before a tool runs and the
 * result after it: the assistant sees a failed call either way, while the tool's
 * own outcome says nothing, or says it worked.
 */
import { z } from "zod";
import { CONNECTOR_TOOLS } from "./tools.js";
import type { FailReason } from "./types.js";

export interface RejectedCall {
    /** One of our tools, or empty for a name we don't have. */
    tool: string;
    reason: FailReason;
    /**
     * Which input was wrong and how, e.g. "team.moves:too_big". Made only of our own
     * schema's field names and zod's issue codes, never of anything the caller sent.
     */
    detail: string;
}

/**
 * Why the SDK refused a `tools/call` message. `unknown_tool` with a tool's name means the
 * arguments were fine: the tool isn't offered at the moment, if no tool ran.
 */
export function describeRejectedCall(message: unknown): RejectedCall {
    const params = (message as { params?: { name?: unknown; arguments?: unknown } })?.params;
    const tool = CONNECTOR_TOOLS.find(({ name }) => name === params?.name);
    if (!tool) return { tool: "", reason: "unknown_tool", detail: "" };
    const checked = z.object(tool.inputSchema).safeParse(params?.arguments ?? {});
    const issue = checked.success ? undefined : checked.error.issues[0];
    // Every key in a path was matched by the schema: a key it doesn't know is reported on
    // the object that holds it. List positions are left out.
    const path = (issue?.path ?? []).filter((key) => typeof key === "string").join(".");
    return {
        tool: tool.name,
        reason: issue ? "invalid_arguments" : "unknown_tool",
        detail: issue ? `${path || "(all)"}:${issue.code}` : "",
    };
}
