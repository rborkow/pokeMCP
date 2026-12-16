/**
 * The view's side of the MCP Apps protocol: JSON-RPC 2.0 over postMessage
 * with the host page that frames the view.
 *
 * This replaces the `App` class of @modelcontextprotocol/ext-apps. That class
 * brings the MCP client SDK and zod with it, about 95% of every view's HTML,
 * for the handful of messages a view sends and receives. Written out here,
 * the HTML a host loads stays small and readable. The method names, the
 * protocol version and the handshake follow ext-apps 2.0.4 (dist/src/app.js);
 * host.test.ts runs this against that package's own host side (AppBridge).
 *
 * The lifecycle:
 *   1. connect() sends `ui/initialize` and gets the host's capabilities and
 *      context back, then sends `ui/notifications/initialized`.
 *   2. The host pushes the tool call's arguments (`tool-input`) and its result
 *      (`tool-result`), and theme or layout changes (`host-context-changed`).
 *   3. The view reports its height (`size-changed`) whenever its content
 *      changes size, so the host can size the frame.
 *   4. An interactive view may call a server tool (`tools/call`) and tell the
 *      model what the user now sees (`ui/update-model-context`).
 */

/** The MCP Apps protocol version ext-apps 2.0.4 sends. */
export const PROTOCOL_VERSION = "2026-01-26";

/**
 * How long to wait for the host to answer a request, as the SDK does. A tool
 * call's deadline restarts whenever the host reports progress on it.
 */
const REQUEST_TIMEOUT_MS = 60_000;

/** The parts of the host context a view uses. Hosts may send more. */
export interface HostContext {
    theme?: "light" | "dark";
    styles?: {
        variables?: Record<string, string | undefined>;
        css?: { fonts?: string };
    };
    safeAreaInsets?: { top: number; right: number; bottom: number; left: number };
    [key: string]: unknown;
}

/** The parts of the host capabilities a view checks. */
export interface HostCapabilities {
    serverTools?: Record<string, unknown>;
    updateModelContext?: { text?: Record<string, unknown>; [key: string]: unknown };
    [key: string]: unknown;
}

export interface ContentBlock {
    type: string;
    text?: string;
    [key: string]: unknown;
}

/** An MCP tool result, as the host forwards it. */
export interface ToolResult {
    content?: ContentBlock[];
    structuredContent?: unknown;
    isError?: boolean;
    [key: string]: unknown;
}

export interface ToolInput {
    arguments?: Record<string, unknown>;
}

/**
 * How messages reach the host. In a real host this is the parent window
 * (parentWindowChannel); tests connect it to an in-memory host.
 */
export interface Channel {
    post(message: unknown): void;
    /** Start receiving; returns a function that stops. */
    listen(receive: (message: unknown) => void): () => void;
}

/** The parent window, the only sender a view listens to (as ext-apps does). */
export function parentWindowChannel(): Channel {
    return {
        post: (message) => window.parent.postMessage(message, "*"),
        listen: (receive) => {
            const listener = (event: MessageEvent) => {
                if (event.source === window.parent) receive(event.data);
            };
            window.addEventListener("message", listener);
            return () => window.removeEventListener("message", listener);
        },
    };
}

type RequestId = string | number;

interface Pending {
    method: string;
    resolve: (result: unknown) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class HostConnection {
    /** The tool call's arguments. Sent before the result, and not by every host. */
    ontoolinput?: (input: ToolInput) => void;
    /** The tool call's result. */
    ontoolresult?: (result: ToolResult) => void;
    /** The fields of the host context that changed. */
    onhostcontextchanged?: (changed: HostContext) => void;
    onerror?: (error: Error) => void;

    private hostContext: HostContext | undefined;
    private hostCapabilities: HostCapabilities | undefined;
    private nextId = 1;
    /** Keyed by the id as a string, so a host that echoes 1 as "1" still matches. */
    private readonly pending = new Map<string, Pending>();
    private stopListening: (() => void) | undefined;
    private stopResizing: (() => void) | undefined;

    constructor(
        private readonly appInfo: { name: string; version: string },
        private readonly channel: Channel = parentWindowChannel(),
        private readonly options: { autoResize: boolean } = { autoResize: true },
    ) {}

    /**
     * Start listening, then do the handshake. Set the handlers first: the
     * host may send the tool input and result straight after it.
     */
    async connect(): Promise<void> {
        if (this.stopListening) throw new Error("Already connected.");
        this.stopListening = this.channel.listen((message) => this.receive(message));
        try {
            const result = await this.request("ui/initialize", {
                appInfo: this.appInfo,
                appCapabilities: {},
                protocolVersion: PROTOCOL_VERSION,
            });
            // The fields the SDK requires; without them the SDK refuses to connect too.
            if (
                !isRecord(result) ||
                typeof result.protocolVersion !== "string" ||
                !isRecord(result.hostInfo) ||
                !isRecord(result.hostCapabilities) ||
                !isRecord(result.hostContext)
            ) {
                throw new Error("The host's initialize result is incomplete.");
            }
            this.hostCapabilities = result.hostCapabilities as HostCapabilities;
            // A context change that arrived during the handshake is newer than the snapshot.
            this.hostContext = { ...(result.hostContext as HostContext), ...this.hostContext };
            this.notify("ui/notifications/initialized");
            if (this.options.autoResize) this.stopResizing = this.reportSize();
        } catch (error) {
            this.close();
            throw error;
        }
    }

    getHostContext(): HostContext | undefined {
        return this.hostContext;
    }

    getHostCapabilities(): HostCapabilities | undefined {
        return this.hostCapabilities;
    }

    /** Call one of the server's tools through the host. */
    async callServerTool(params: {
        name: string;
        arguments: Record<string, unknown>;
    }): Promise<ToolResult> {
        const result = await this.request("tools/call", params, { progress: true });
        if (!isRecord(result)) throw new Error("The host returned no tool result.");
        return result as ToolResult;
    }

    /** Replace what the model is told about this view. */
    async updateModelContext(params: { content: ContentBlock[] }): Promise<void> {
        await this.request("ui/update-model-context", params);
    }

    close(): void {
        this.stopResizing?.();
        this.stopResizing = undefined;
        this.stopListening?.();
        this.stopListening = undefined;
        for (const [id, pending] of this.pending) {
            clearTimeout(pending.timer);
            pending.reject(new Error("The connection to the host closed."));
            this.pending.delete(id);
        }
    }

    /**
     * Send a request. With `progress`, it carries a progress token (its id, as
     * the SDK does) and each progress notice restarts the deadline. A request
     * that times out is cancelled, so the host can stop working on it.
     */
    private request(
        method: string,
        params: Record<string, unknown>,
        { progress = false } = {},
    ): Promise<unknown> {
        const id = this.nextId++;
        const key = String(id);
        const sent = progress
            ? { ...params, _meta: { ...(params._meta as object), progressToken: id } }
            : params;
        return new Promise((resolve, reject) => {
            const pending: Pending = { method, resolve, reject, timer: undefined as never };
            pending.timer = this.startDeadline(key, pending);
            this.pending.set(key, pending);
            this.channel.post({ jsonrpc: "2.0", id, method, params: sent });
        });
    }

    private startDeadline(key: string, pending: Pending): ReturnType<typeof setTimeout> {
        return setTimeout(() => {
            if (this.pending.get(key) !== pending) return;
            this.pending.delete(key);
            this.notify("notifications/cancelled", {
                requestId: Number(key),
                reason: "The view stopped waiting.",
            });
            pending.reject(new Error(`The host didn't answer ${pending.method}.`));
        }, REQUEST_TIMEOUT_MS);
    }

    private notify(method: string, params?: Record<string, unknown>): void {
        this.channel.post(
            params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params },
        );
    }

    private receive(message: unknown): void {
        if (!isRecord(message) || message.jsonrpc !== "2.0") return;
        const { id, method } = message;
        const hasId = typeof id === "string" || typeof id === "number";

        if (typeof method === "string") {
            if (hasId) this.answer(id, method);
            else this.handleNotification(method, message.params);
            return;
        }
        // A response carries a result or an error; anything else isn't one,
        // and mustn't use up the request it names.
        const isResult = "result" in message;
        const isError = isRecord(message.error);
        if (!hasId || isResult === isError) return;

        const key = String(id);
        const pending = this.pending.get(key);
        if (!pending) return;
        this.pending.delete(key);
        clearTimeout(pending.timer);
        if (isError) {
            const text = (message.error as Record<string, unknown>).message;
            pending.reject(new Error(typeof text === "string" ? text : "The host refused."));
        } else {
            pending.resolve(message.result);
        }
    }

    /**
     * Requests from the host. A view only needs to answer `ping` and the
     * teardown notice (it holds nothing to save); anything else is refused.
     */
    private answer(id: RequestId, method: string): void {
        if (method === "ping" || method === "ui/resource-teardown") {
            this.channel.post({ jsonrpc: "2.0", id, result: {} });
            return;
        }
        this.channel.post({
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Method not found: ${method}` },
        });
    }

    private handleNotification(method: string, params: unknown): void {
        const fields = isRecord(params) ? params : {};
        try {
            switch (method) {
                case "ui/notifications/tool-input":
                    this.ontoolinput?.(fields as ToolInput);
                    break;
                case "ui/notifications/tool-result":
                    this.ontoolresult?.(fields as ToolResult);
                    break;
                case "ui/notifications/host-context-changed":
                    this.hostContext = { ...this.hostContext, ...fields };
                    this.onhostcontextchanged?.(fields as HostContext);
                    break;
                case "notifications/progress": {
                    const key = String(fields.progressToken);
                    const pending = this.pending.get(key);
                    if (pending) {
                        clearTimeout(pending.timer);
                        pending.timer = this.startDeadline(key, pending);
                    }
                    break;
                }
                // Partial input and cancellation don't change what a finished
                // view shows.
                default:
                    break;
            }
        } catch (error) {
            this.onerror?.(error instanceof Error ? error : new Error(String(error)));
        }
    }

    /**
     * Tell the host the view's size whenever it changes, measured as ext-apps
     * measures it: the document's height at `max-content`, and the window's width.
     */
    private reportSize(): () => void {
        if (typeof ResizeObserver === "undefined") return () => {};
        let scheduled = false;
        let lastWidth = 0;
        let lastHeight = 0;
        const measure = () => {
            if (scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => {
                scheduled = false;
                const root = document.documentElement;
                const previous = root.style.height;
                root.style.height = "max-content";
                const height = Math.ceil(root.getBoundingClientRect().height);
                root.style.height = previous;
                const width = Math.ceil(window.innerWidth);
                if (width === lastWidth && height === lastHeight) return;
                lastWidth = width;
                lastHeight = height;
                this.notify("ui/notifications/size-changed", { width, height });
            });
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(document.documentElement);
        observer.observe(document.body);
        return () => observer.disconnect();
    }
}
