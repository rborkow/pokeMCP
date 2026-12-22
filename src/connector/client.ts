/**
 * Which assistant a request comes from, for usage reporting.
 *
 * Only the software is identified, never a person: the family is derived from
 * the client name an MCP client reports when it connects and from the
 * User-Agent of its HTTP requests.
 */
export type ClientFamily =
    | "claude"
    | "chatgpt"
    | "codex"
    | "muse"
    | "google"
    /** Directory crawlers, uptime checks and scanners. */
    | "monitor"
    | "other";

/** The families that are an assistant a person is using, as opposed to crawlers and tools. */
export const ASSISTANT_FAMILIES: readonly ClientFamily[] = [
    "claude",
    "chatgpt",
    "codex",
    "muse",
    "google",
];

/** `word` standing on its own: "codex_cli_rs" and "Muse/1.0", not "codexguild" or "museum". */
const hasWord = (word: string, value: string) =>
    new RegExp(`(^|[^a-z])${word}([^a-z]|$)`, "i").test(value);

/**
 * Names that automated checks give themselves. Most say what they are; the rest are the
 * busiest ones seen in the usage data (December 2026). Anything missed is "other", as it was
 * before this family existed, so add a name only when it is frequent.
 */
const MONITOR =
    /^google-|prob(e|er|ing)|bots?([^a-z]|$)|crawl|scan|monitor|liveness|health|check|catalog|directory|registry|census|index|watch|verif|survey|observatory|snapshot|mcpbeat|glama|histor|talaria|toolpulse|collector|audit/i;

/** Classify by the reported client name first, then by the User-Agent. */
export function classifyClient(
    clientName: string | null | undefined,
    userAgent: string | null | undefined,
): ClientFamily {
    for (const value of [clientName, userAgent]) {
        if (!value) continue;
        if (/claude|anthropic/i.test(value)) return "claude";
        // Codex reports "codex-mcp-client" or "openai-mcp Codex"; check it before
        // the generic OpenAI match. ChatGPT's own tool calls carry only the
        // "openai-mcp" User-Agent, so those stay "chatgpt".
        if (hasWord("codex", value)) return "codex";
        if (/openai|chatgpt/i.test(value)) return "chatgpt";
        if (hasWord("muse", value)) return "muse";
        // Gemini names itself when it connects. Its requests carry the User-Agent product
        // "Google" and nothing else; Googlebot and Google-Extended are crawlers.
        if (hasWord("gemini", value) || /^google(\/|\s|$)/i.test(value)) return "google";
    }
    // After every assistant check, so an assistant is never taken for a crawler.
    if ([clientName, userAgent].some((value) => value && MONITOR.test(value))) return "monitor";
    return "other";
}

/**
 * The product name at the start of a User-Agent ("python-httpx" from
 * "python-httpx/0.27.0"), without versions or the rest of the string. Kept so
 * a client the classifier does not recognise can still be told apart.
 */
export function userAgentProduct(userAgent: string | null | undefined): string {
    if (!userAgent) return "";
    const match = /^[A-Za-z0-9._-]+/.exec(userAgent.trim());
    return match ? match[0].slice(0, 40) : "";
}

/** A reported client name or version, trimmed to something safe to store and show. */
export function cleanClientLabel(value: string | undefined): string {
    if (!value) return "";
    return value
        .replace(/[^\w .@/+-]/g, "")
        .trim()
        .slice(0, 60);
}
