/**
 * Renders a view's component with fixture data, outside any host, so views
 * can be checked and screenshotted in both themes. Not part of any build the
 * Worker serves.
 *
 * Each view registers itself by exporting `preview(params)` from
 * src/views/<name>/preview.tsx; open ?view=<name>&theme=dark. Any other query
 * parameters are the view's own preview states.
 */
import { applyDocumentTheme } from "@modelcontextprotocol/ext-apps";
import type { JSX } from "preact";
import { render } from "preact";
import "../shared/base.css";

type PreviewModule = { preview: (params: URLSearchParams) => JSX.Element };

const modules = import.meta.glob<PreviewModule>("../views/*/preview.tsx", { eager: true });
const VIEWS: Record<string, PreviewModule["preview"]> = {};
for (const [path, module] of Object.entries(modules)) {
    const name = path.split("/").at(-2);
    if (name) VIEWS[name] = module.preview;
}

const params = new URLSearchParams(location.search);
applyDocumentTheme(params.get("theme") === "dark" ? "dark" : "light");
document.body.style.background = "var(--color-background-primary)";

const view = VIEWS[params.get("view") ?? "type-chart"];
render(
    view ? view(params) : <p>Unknown view. Known: {Object.keys(VIEWS).join(", ")}</p>,
    document.getElementById("root") as HTMLElement,
);
