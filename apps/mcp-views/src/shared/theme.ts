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

export function applyHostStyleVariables(variables: Record<string, string | undefined>): void {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(variables)) {
        if (value !== undefined) root.style.setProperty(name, value);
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
