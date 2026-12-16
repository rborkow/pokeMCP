// @vitest-environment node
import { describe, expect, it } from "vitest";
import { apexRedirect } from "./apex-redirect";

describe("bare-domain redirect", () => {
    it("sends the bare domain to the same path and query on www", () => {
        const response = apexRedirect(new Request("https://pokemcp.com/reports?month=2026-11"));
        expect(response?.status).toBe(301);
        expect(response?.headers.get("Location")).toBe("https://www.pokemcp.com/reports?month=2026-11");
    });

    it("keeps the path for any request the Worker sees", () => {
        const response = apexRedirect(new Request("https://pokemcp.com/favicon.ico"));
        expect(response?.headers.get("Location")).toBe("https://www.pokemcp.com/favicon.ico");
    });

    it.each(["https://www.pokemcp.com/", "http://localhost:3000/", "https://pokemcp.com.evil.test/"])(
        "leaves %s alone",
        (url) => {
            expect(apexRedirect(new Request(url))).toBeNull();
        },
    );
});
