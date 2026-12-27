const CLIENT_LABELS: Record<string, string> = {
    claude: "Claude",
    chatgpt: "ChatGPT",
    codex: "Codex",
    muse: "Muse",
    google: "Google (Gemini)",
    monitor: "Directory checks",
    other: "Other clients",
    "": "Not recorded",
};
export const clientLabel = (client: string) => CLIENT_LABELS[client] ?? client;

/** Clients a person is using, as opposed to directory checks and unknown software. */
export const ASSISTANTS = ["claude", "chatgpt", "codex", "muse", "google"];

/** Failure reason codes recorded by the connector (FailReason in src/connector/types.ts). */
const REASON_LABELS: Record<string, string> = {
    unknown_pokemon: "Unknown Pokémon",
    non_english_name: "Name not in English",
    unknown_move: "Unknown move",
    unknown_item: "Unknown item",
    unknown_ability: "Unknown ability",
    unknown_nature: "Unknown nature",
    not_in_champions: "Not in Pokémon Champions",
    // Recorded until December 2026, before the kinds were told apart.
    unknown_name: "Unknown move, item, ability or nature",
    invalid_input: "Impossible values",
    no_usage: "No usage data for it",
    data_gap: "Missing from game data",
    data_unavailable: "Data couldn't load",
    insufficient_history: "Not enough history yet",
    exception: "Unexpected error",
    invalid_arguments: "Inputs in the wrong form",
    unknown_tool: "No such tool",
    invalid_result: "Result didn't fit its schema",
    "": "Not recorded",
};
export const reasonLabel = (reason: string) => REASON_LABELS[reason] ?? reason;
