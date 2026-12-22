// Run with node --import tsx scripts/smoke-views.ts <MCP endpoint>.
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { getCurrentRegulation, usageRegulationFor } from "../src/connector/formats.js";
import { CONNECTOR_TOOLS } from "../src/connector/tools.js";
import { viewUri } from "../src/connector/views/index.js";
import { VIEW_HTML } from "../src/connector/views/view-html.js";

async function smoke(pin?: "2026-07-28") {
    const url = new URL(process.argv[2]);
    const transport = new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { "User-Agent": "pokeMCP-probe/1.0" } },
    });
    const client = new Client(
        { name: "pokeMCP-probe", version: "1.0" },
        pin ? { versionNegotiation: { mode: { pin } } } : undefined,
    );
    try {
        await client.connect(transport);
        const { tools } = await client.listTools();
        // A deployment can also serve tools a variable switches on (staging does).
        const served = new Set(tools.map((t) => t.name));
        assert.ok(CONNECTOR_TOOLS.every((t) => served.has(t.name)));
        const expected = CONNECTOR_TOOLS.filter((t) => t.view);
        assert.equal(expected.length, 5);
        const { resources } = await client.listResources();
        assert.equal(resources.length, expected.length);
        for (const { name, view } of expected) {
            assert.ok(view);
            const uri = viewUri(view);
            assert.equal(
                (tools.find((t) => t.name === name)?._meta?.ui as { resourceUri: string })
                    ?.resourceUri,
                uri,
            );
            assert.ok(resources.some((r) => r.uri === uri));
            const { contents } = await client.readResource({ uri });
            assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
            assert.ok(contents[0].text === VIEW_HTML[view].html, uri);
        }
        console.log(pin ?? "legacy", "all five views match this build");
        async function call(name: string, args: Record<string, unknown>) {
            const result = await client.callTool({ name, arguments: args });
            const text = (result.content as { text: string }[])[0].text;
            assert.ok(
                !result.isError && text && result.structuredContent,
                `${name} ${text.slice(0, 200)}`,
            );
            return result.structuredContent as Record<string, any>;
        }
        const attacker = {
            pokemon: "Garchomp",
            nature: "Jolly",
            statPoints: { hp: 2, atk: 32, spe: 32 },
            ability: "Rough Skin",
            item: "none",
        };
        const defender = {
            pokemon: "Kingambit",
            nature: "Adamant",
            statPoints: { hp: 32, atk: 32, def: 2 },
            ability: "Defiant",
            item: "Chople Berry",
        };
        const damage = { attacker, defender, move: "Earthquake" };
        assert.equal((await call("calculate_damage", damage)).damage.min, 108);
        assert.ok(
            (await call("calculate_damage", { ...damage, field: { singleTarget: true } })).damage
                .min > 108,
        );
        const pokemon = [attacker, defender];
        assert.notEqual(
            (await call("compare_speed", { pokemon })).order[0].slot,
            (await call("compare_speed", { pokemon, trickRoom: true })).order[0].slot,
        );
        const team = [
            "Garchomp",
            "Kingambit",
            "Incineroar",
            "Whimsicott",
            "Tyranitar",
            "Sinistcha",
        ];
        await call("analyze_team_types", { team });
        await call("get_usage_trend", { pokemon: "Kingambit" });
        const plan = await call("plan_matchup", {
            team: team.map((pokemon) => ({ pokemon })),
            opponent: [...team].reverse(),
        });
        assert.equal(plan.bring.indices.length, 4);
        const current = getCurrentRegulation();
        const source = usageRegulationFor(current);
        for (const name of ["get_top_usage", "get_pokemon_usage", "get_teammates"]) {
            const result = await call(name, {
                format: current.id,
                ...(name === "get_top_usage" ? {} : { pokemon: "Kingambit" }),
            });
            assert.equal(result.format, source?.id);
            if (source?.id !== current.id)
                assert.ok(result.notice && result.requestedFormat === current.id);
        }
        console.log(pin ?? "legacy", "tool results, recalculation and usage provenance passed");
    } finally {
        await client.close();
    }
}
smoke()
    .then(() => smoke("2026-07-28"))
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
