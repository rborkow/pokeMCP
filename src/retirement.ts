// Legacy integration endpoints that stay retired. The public MCP endpoint
// itself (`/mcp`, Streamable HTTP) is live again as the VGC Teambuilder connector.
const RETIRED_INTEGRATION_PATHS = new Set(["/sse", "/sse/message", "/api/tools"]);

export function getRetirementResponse(pathname: string, method: string): Response | null {
    const retiresIntegration = RETIRED_INTEGRATION_PATHS.has(pathname);
    const retiresStoredTeamCreation = pathname === "/api/team/share" && method === "POST";
    const retiresTeamImage = pathname.startsWith("/og/team/");
    if (!retiresIntegration && !retiresStoredTeamCreation && !retiresTeamImage) return null;

    let message =
        "This endpoint has been retired. Connect an MCP client over Streamable HTTP at https://api.pokemcp.com/mcp.";
    if (retiresStoredTeamCreation) {
        message = "New stored team links have been retired. Existing /t/ links remain readable.";
    } else if (retiresTeamImage) {
        message = "Team preview images have been retired. Existing /t/ links remain readable.";
    }

    return new Response(
        JSON.stringify({
            error: "gone",
            message,
        }),
        {
            status: 410,
            headers: {
                "Content-Type": "application/json",
                "Cache-Control": "public, max-age=3600",
            },
        },
    );
}
