/**
 * MCP Apps views: interactive HTML that hosts such as Claude and ChatGPT
 * render beside a tool's result. Each view is one self-contained document
 * built from apps/mcp-views into view-html.ts and served by `resources/read`
 * at a `ui://` URI that carries a hash of its HTML.
 *
 * Views are an enhancement. A tool with a view returns the same Markdown text
 * and `structuredContent` as before, so a host without MCP Apps support, and
 * the model itself, lose nothing.
 *
 * The extension's spec says a server SHOULD offer UI metadata only to clients
 * that advertise the extension. This server can't: it is stateless and marks
 * `tools/list` publicly cacheable, so every caller must get the same list.
 * Hosts that don't support the extension ignore `_meta.ui`, which the spec
 * allows.
 */

import { RESOURCE_MIME_TYPE, registerAppResource } from "@modelcontextprotocol/ext-apps/server";
import {
    type McpServer,
    ResourceNotFoundError,
    ResourceTemplate,
} from "@modelcontextprotocol/server";
import { VIEW_HTML, type ViewName } from "./view-html.js";

export type { ViewName };

/** The MCP Apps extension id, as servers and clients advertise it. */
export const UI_EXTENSION_ID = "io.modelcontextprotocol/ui";

/** Directory-facing description of each view, shown by hosts that list resources. */
const VIEW_INFO: Record<ViewName, { title: string; description: string }> = {
    matchup: {
        title: "Matchup plan",
        description:
            "Grid of each of your six against each of theirs, with the four to bring and the " +
            "two to lead marked, from plan_matchup.",
    },
    "damage-calc": {
        title: "Damage calculation",
        description:
            "One move's damage against one Pokémon as an HP bar with the knock-out chance, " +
            "with battle conditions the user can change, from calculate_damage.",
    },
    "speed-ladder": {
        title: "Speed ladder",
        description:
            "Turn order ranked by final Speed, with Trick Room and Tailwind switches, " +
            "from compare_speed.",
    },
    "type-chart": {
        title: "Defensive type chart",
        description:
            "Chart of how each attacking type hits each team member, from analyze_team_types.",
    },
    "usage-trend": {
        title: "Usage trend",
        description: "Chart of one Pokémon's monthly usage and rank, from get_usage_trend.",
    },
};

/**
 * Whether this deployment serves views. Off unless the Worker's `MCP_APPS`
 * variable is "on", so production can ship the code before the views are
 * turned on (and turn them off again without a deploy of new code).
 */
export function viewsEnabled(env: { MCP_APPS?: string } | undefined): boolean {
    return env?.MCP_APPS === "on";
}

/** The resource URI for a view. Changes whenever the view's HTML changes. */
export function viewUri(view: ViewName): string {
    return `ui://vgc-teambuilder/${view}-${VIEW_HTML[view].hash}.html`;
}

/**
 * The view an earlier URI named: `<view>-<any 12-hex hash>.html`. A deploy that
 * changes a view's HTML gives it a new URI, but hosts keep the old one for a
 * while: a cached tool list (up to an hour), and in ChatGPT the published tool
 * definition until its review of the new one passes, which can take longer.
 * OpenAI asks that every published UI resource URI keep working meanwhile. An
 * old URI therefore serves the current HTML, which renders the current tool
 * results that the host pairs it with.
 */
export function viewForUri(uri: string): ViewName | undefined {
    const match = /^ui:\/\/vgc-teambuilder\/([a-z-]+)-[0-9a-f]{12}\.html$/.exec(uri);
    if (!match || !Object.keys(VIEW_HTML).includes(match[1])) return undefined;
    return match[1] as ViewName;
}

/**
 * ChatGPT's name for the app's own domain ("Open in app" and link handling).
 * OpenAI requires it on a plugin with UI. Only ChatGPT's key is set: the
 * standard `_meta.ui.domain` instead names the view's sandbox origin, which
 * each host formats its own way (Claude derives one), so setting it to the
 * site's address could stop a view rendering.
 */
const OPENAI_WIDGET_DOMAIN = "https://www.pokemcp.com";

/** `_meta` for a view's contents in `resources/read`. */
function viewContentMeta(): Record<string, unknown> {
    return {
        ui: {
            csp: { connectDomains: [], resourceDomains: [] },
            prefersBorder: true,
        },
        "openai/widgetDomain": OPENAI_WIDGET_DOMAIN,
    };
}

/** One view's `resources/read` result, at the URI the host asked for. */
function viewContents(view: ViewName, uri: string) {
    return {
        contents: [
            {
                uri,
                mimeType: RESOURCE_MIME_TYPE,
                text: VIEW_HTML[view].html,
                _meta: viewContentMeta(),
            },
        ],
    };
}

/** `_meta` for a tool that renders with a view. */
export function viewToolMeta(view: ViewName): Record<string, unknown> {
    const resourceUri = viewUri(view);
    // The flat "ui/resourceUri" key is the extension's older spelling, still
    // read by some hosts; ext-apps' registerAppTool sets both the same way.
    return { ui: { resourceUri }, "ui/resourceUri": resourceUri };
}

/** Register every view as a `ui://` resource. */
export function registerViews(server: McpServer): void {
    for (const view of Object.keys(VIEW_HTML) as ViewName[]) {
        const uri = viewUri(view);
        const info = VIEW_INFO[view];
        registerAppResource(
            server,
            info.title,
            uri,
            {
                description: info.description,
                // Views load nothing from outside the document: no fonts,
                // images or scripts from other domains, and no fetches. An
                // empty CSP list keeps the host's strictest default.
                _meta: {
                    ui: { csp: { connectDomains: [], resourceDomains: [] } },
                    "openai/widgetDomain": OPENAI_WIDGET_DOMAIN,
                },
            },
            async () => viewContents(view, uri),
        );
    }

    // Earlier URIs of the views (see viewForUri). Readable, never listed: the
    // template has no list callback, so resources/list still shows only the
    // current five.
    server.registerResource(
        "Earlier view addresses",
        new ResourceTemplate("ui://vgc-teambuilder/{file}", { list: undefined }),
        {
            description:
                "A view's address from an earlier deployment, kept working for hosts that " +
                "still hold an older tool list. Serves the current version of that view.",
            mimeType: RESOURCE_MIME_TYPE,
            // Not cacheable, unlike the exact reads. This answers any hash, so
            // during a rollback an older deployment would serve its own HTML
            // under a newer hash; a shared cache must not keep that for an hour.
            cacheHint: { ttlMs: 0, cacheScope: "private" },
        },
        async (uri) => {
            const view = viewForUri(uri.href);
            if (!view) throw new ResourceNotFoundError(uri.href);
            return viewContents(view, uri.href);
        },
    );
}
