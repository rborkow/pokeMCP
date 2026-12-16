/**
 * Apply the host's theme, CSS variables and fonts to the view's document,
 * as ext-apps' applyDocumentTheme, applyHostStyleVariables and
 * applyHostFonts do (base.css reads the variables, with fallbacks).
 */

export function applyDocumentTheme(theme: "light" | "dark"): void {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme;
}

/**
 * Only custom properties (`--name`) with string values: the SDK's schema allows
 * no others, and a property like `display` would change the view itself.
 */
export function applyHostStyleVariables(variables: Record<string, unknown>): void {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(variables)) {
        if (name.startsWith("--") && typeof value === "string") root.style.setProperty(name, value);
    }
}

/** The host's font CSS (usually @font-face rules), added once. */
export function applyHostFonts(css: string): void {
    if (document.getElementById("__mcp-host-fonts")) return;
    const style = document.createElement("style");
    style.id = "__mcp-host-fonts";
    style.textContent = css;
    document.head.appendChild(style);
}
