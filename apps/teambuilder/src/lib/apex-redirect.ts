/** The bare domain. It serves nothing of its own: every request moves to `www`. */
export const APEX_HOST = "pokemcp.com";
export const CANONICAL_ORIGIN = "https://www.pokemcp.com";

/**
 * A permanent redirect from the bare domain to the same path on `www`, or
 * `null` for any other host. The bare domain is attached to this Worker so
 * it resolves at all: Claude's directory reads a connector's logo from the
 * favicon of the server's main domain (`pokemcp.com` for `api.pokemcp.com`),
 * and with no DNS record there it showed a placeholder.
 */
export function apexRedirect(request: Request): Response | null {
    const url = new URL(request.url);
    if (url.hostname !== APEX_HOST) return null;
    return Response.redirect(`${CANONICAL_ORIGIN}${url.pathname}${url.search}`, 301);
}
