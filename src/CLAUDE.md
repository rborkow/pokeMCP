# MCP Worker (Cloudflare Workers)

The Worker deployed at `api.pokemcp.com`. It does three things:

- serves **VGC Teambuilder**, the public MCP connector, at `/mcp`;
- pulls **tournament results** from Limitless once a day, for the website;
- serves a few **legacy and admin endpoints** (shared-team links, feedback, analytics).

It calls no AI model.

## The connector (`connector/`)

18 read-only tools, no auth, Champions regulations only. It is intended for the Claude and
ChatGPT directories, so tool names, descriptions, annotations and output schemas are a
published contract.

```
index.ts /mcp → connector/http.ts handleMcpRequest() → connector/register.ts
connector/http.ts       stateless Streamable HTTP, MCP 2026-07-28 and 2025-era: a fresh server per POST
connector/tools.ts      CONNECTOR_TOOLS: name, title, description, input/output schemas
├── connector/pokemon.ts  lookup_pokemon, validate_moveset, analyze_team_types (bundled data)
├── connector/team.ts     list_formats, validate_team (regulations/ + KV eligible list)
├── connector/usage.ts    get_top_usage, get_pokemon_usage, get_teammates,
│                         get_checks_and_counters (KV, via stats.ts loaders)
├── connector/trends.ts   get_usage_trend, get_meta_shifts, get_usage_momentum (D1, via
│                         meta-history.ts computations)
├── connector/matchup.ts  calculate_damage, compare_speed, check_team_threats
│                         (@smogon/calc in Champions mode + KV usage for default sets)
├── connector/tournaments.ts  get_tournament_teams (D1). The `TOURNAMENT_TOOL`
│                         variable set to "off" withdraws it
├── connector/formats.ts  `format` = a regulation id; defaults: regulation in effect / newest with stats
└── connector/views/      MCP Apps views: `ui://` resources + `_meta.ui` on tools that have one
                          (view-html.ts is generated from apps/mcp-views)
```

- The endpoint is stateless. No session is created and no Durable Object is involved: a
  session object per conversation cost about a second before the first tool could run. Do
  not add anything that needs state between requests (resources subscriptions,
  server-initiated messages) without rethinking that. `GET` and `DELETE` return 405, and a
  session id sent by an older client is ignored.
- It speaks two protocol eras on the same URL, using the official TypeScript SDK v2
  (`@modelcontextprotocol/server`). `isLegacyRequest()` routes each POST:
  - **2026-07-28** requests (per-request `_meta`, plus `MCP-Protocol-Version`, `Mcp-Method`
    and `Mcp-Name` headers) go to the SDK's `createMcpHandler`. It handles
    `server/discover`, header validation (`-32020`), version mismatches (`-32022`), and the
    `resultType`, `serverInfo` and cache fields on results.
  - **2025-era** requests (the `initialize` handshake) go to a stateless transport with
    JSON replies.

  Both use the same `buildServer()`, so the tools can't drift between eras.
- `tools/list` and `server/discover` are marked cacheable for `LIST_CACHE_TTL_MS` (one hour,
  public), because a tool's description names the default regulation. The server
  advertises `tools.listChanged: false`, since a stateless server can't send that
  notification.
- Tool schemas are zod 4 and publish as JSON Schema 2020-12. `scripts/generate-tool-docs.ts`
  reads zod 4 internals (`_def.type`), so check its output after a zod upgrade.
- Every tool returns `structuredContent` matching its `outputSchema` plus equivalent Markdown
  text. A failure is `fail(message)`, sent as a tool error (`isError`) — keep messages
  actionable and free of internals (no script names, binding names or file paths).
- All tools carry `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`.
- One operation per tool. Do not add a tool that switches on a `type` argument; directory
  reviews reject that.
- `connector/` must not import `cloudflare:*`, so the whole surface runs under `node --test`
  through the MCP SDK's in-memory transport (`__tests__/connector.test.ts`).
- Usage recording (`mcp-usage.ts` → `analytics.ts`) stores operational metrics only: the
  kind of request, tool, format, outcome, duration, and which assistant software made it.
  Calls the SDK refuses itself (`rejected-calls.ts`) are recorded as failures too, by our own
  schema's field names only. Arguments and results are never recorded. The privacy policy lists exactly this, so change
  both together. Stored column positions are documented in `analytics.ts`; add columns at the
  end and never reuse one.
- Usage percentages are shares of a Pokémon's sets (denominator = its total ability weight),
  not shares of move or teammate slots.
- Move legality uses `getFullLearnset()` (data-loader.ts), which follows pre-evolutions and
  base formes like Pokémon Showdown does. A species' own learnset entry alone rejects about
  a third of the moves actually used on the ladder.
- Tools accept the Mega names the usage tools report ("Charizard-Mega-Y"), including Megas
  the bundled dex lacks — resolve names with `resolvePokemon()` in `connector/pokemon.ts`.
  They also take the game's word order ("Mega Charizard Y", "Alolan Ninetales") and players'
  short names ("Landorus-T"). `canonicalPokemonName()` in `connector/names.ts` does this, only
  when a spelling can mean one Pokémon; anything that reads usage by name goes through it
  first, or the lookup misses. Look moves, items, abilities and natures up with
  `resolveNamed()`, which tells a wrong name from a real one that isn't in Champions.
- A tool that needs several usage records reads them concurrently (`inSlotOrder` keeps the
  first failure in input order). Reading them one after another was most of `plan_matchup`,
  `check_team_threats` and `find_counters`' latency. A call's `double1` only shows waiting on
  KV and D1: the Workers clock does not advance during computation. A Worker
  can't time its own computing, not even after real I/O: compare with Cloudflare's CPU and wall
  times, which `/admin/api/waits` returns as `server`. None of them includes starting an isolate.
- Momentum needs three monthly snapshots. Regulations last about three months, so a higher
  minimum makes the tool unusable for the regulation being played.
  While a new regulation has a single snapshot, `get_meta_shifts` and `get_usage_momentum` use
  the newest earlier regulation that can be compared and say so (`loadComparableHistory`).
- Do not hard-code a regulation as "current". `list_formats` derives each one's status from
  its dates. Legality and calculation tools default to the regulation in effect
  (`getCurrentRegulation`); usage tools default to the newest regulation with published
  statistics (`getDefaultUsageRegulation`). While the regulation in effect has no statistics,
  calculations take unstated sets from the newest earlier regulation's (`usageSource` in
  `connector/matchup.ts`) and say so in their assumptions.
- Usage has two sources. A regulation with a `showdownFormatId` reads Smogon's monthly ladder
  data; one without reads MunchStats' in-game rankings (`statsKeyFor`), which differ in shape:
  ranks instead of percentages, display names instead of ids as keys, Megas counted with their
  base Pokémon, and sets for the most used Pokémon only. `ingame-records.ts` converts a record
  when `getPokemonStats` reads it, so tools see one shape. Read records only through
  `getPokemonStats`, never show rank data's `usage` (always 0) as a percentage, and test a
  usage change against both shapes (`__tests__/ingame-usage.test.ts` builds the in-game one
  with the ingestion's own normalizer).
- Output objects publish `additionalProperties: false`, and hosts cache tool definitions, so a
  new output field, even an optional one, makes a client with the old schema reject the result.
  Put new facts in existing text, `notice` or `assumptions` fields.
- A Mega's ability comes from `champions-dex.ts` or `regulations/mega-data.ts`: the bundled
  Pokédex lists the base Pokémon's ability for most Megas new to Champions.
- `@smogon/calc` releases lag new regulations. `connector/champions-calc.ts` lets the
  Champions data fall back to its Gen 9 data for listed Pokémon and items, and lists items
  whose boost its Champions mechanics leave out. Moves a balance update adds go in
  `src/champions-learnsets.ts`. Tests fail when an entry in either becomes redundant.
- Matchup tools are single calculations, never a played-out battle. Every result lists what
  it assumed, above all any part of a set that was filled in from usage data because the
  caller left it out, and that spread moves are taken at their reduced doubles damage. Keep
  that: an assistant cannot see a silent default.
- `@smogon/calc` is pinned to an exact version and loaded on first use (it is about 900 KB
  of data for every generation). `matchup.test.ts` pins results worked out by hand, so a
  library change shows up as a failing test. Champions is generation 0 in that library.
- Tournament results hold text organizers and players typed. `connector/tournaments.ts` returns
  only game terms it recognizes, quotes the event's name, and never returns a player's; keep all three.
- After changing a tool, run `bun run generate-tool-docs` (README + apps/docs tools page).

### MCP Apps views (`connector/views/`)

Hosts that support the MCP Apps extension (`io.modelcontextprotocol/ui`) render a view beside a
tool's result. Five tools have one: `analyze_team_types` → `type-chart`, `plan_matchup` →
`matchup`, `compare_speed` → `speed-ladder`, `calculate_damage` → `damage-calc` and
`get_usage_trend` → `usage-trend`. The Speed ladder and the damage calculator are interactive:
they call their own tool again through the host (`app.callServerTool`) with one input changed,
and report what the user now sees with `updateModelContext`. `compare_speed`'s `order[].slot`
exists so the ladder can map a row back to its entry in the request.

- Gated by the `MCP_APPS` Worker variable: "on" in all three environments. Off, the server offers no
  resources, no extension and no `_meta.ui`, exactly as before.
- On, a tool with `view` set in `CONNECTOR_TOOLS` carries `_meta.ui.resourceUri` (and the older
  flat `ui/resourceUri` key), and `resources/read` serves the view's HTML as
  `text/html;profile=mcp-app` with empty CSP lists. The URI ends in a hash of the HTML, so a host
  never pairs a cached old view with a new result.
- The extension spec says a server SHOULD offer UI metadata only to clients that advertise the
  extension. This server can't: it is stateless and `tools/list` is publicly cacheable, so every
  caller gets the same list. Hosts without the extension ignore `_meta.ui`.
- Still stateless: the host reads the view once, and a view that recalculates sends an ordinary
  `tools/call` through the host. The tool's text and `structuredContent` are unchanged, so the
  model and text-only hosts lose nothing.
- `resources/list` and `resources/read` are cacheable like `tools/list` (one hour), and are
  reported as request kinds in usage analytics.
- A deploy that changes a view's HTML gives it a new URI, but hosts keep asking for the old one
  for a while: a cached tool list for up to an hour, and ChatGPT the published tool definition
  until its continuous review of the new one passes. OpenAI asks that every published UI resource
  URI keep working meanwhile. So a `ui://vgc-teambuilder/<view>-<any hash>.html` URI serves that
  view's current HTML, through an unlisted resource template (`viewForUri`); `resources/list`
  still shows only the current five, and a read through the template is marked uncacheable
  (it answers any hash, so in a rollback an older deploy could serve its HTML under a newer one).
- So HTML and results from different deploys meet, in both directions: an old URI gets new HTML,
  and a host can replay a saved result into it. Keep view changes compatible both ways: new HTML
  must still render results an earlier deploy produced (keep reading a field such as
  `compare_speed`'s `order[].slot` until no published definition lacks it), and output changes
  stay additive. For an incompatible view, add it under a new name and keep the old name in
  `VIEW_HTML`, so its published URIs still resolve, until ChatGPT has published tool
  definitions that no longer point at it.
- Turning `MCP_APPS` off can't take back HTML a host has already cached: it may keep rendering
  the old view beside results for a while. That fails safe (the view is read-only and the text
  answer is complete), but don't treat switching the flag off as an instant kill switch.
- View contents carry `_meta["openai/widgetDomain"]` (`https://www.pokemcp.com`), which OpenAI
  requires on a plugin with UI. Don't set the standard `_meta.ui.domain` to the same value: in
  the spec it names the view's sandbox origin, whose format each host decides (Claude derives
  its own), so a wrong value can stop a view rendering.
- `view-html.ts` is generated (`bun run build:views`); don't edit it. See
  [`apps/mcp-views/CLAUDE.md`](../apps/mcp-views/CLAUDE.md).

## Modules

```
index.ts               routes and the daily schedule
├── connector/         the public MCP tools (above)
├── regulations/       regulation registry, eligible-list loader, team validator, Mega data
├── stats.ts           KV loaders for current-month usage + checks-and-counters parsing
├── ingame-records.ts  converts MunchStats' in-game records to the Smogon shape
├── meta-history.ts    D1 reads and trend computations over monthly usage history
├── data-loader.ts     bundled Pokémon Showdown data (data/*.ts) and full learnsets
├── tournaments/ingestion.ts   daily Limitless tournament ingestion into META_DB
├── mcp-rate-limit.ts  per-IP ceiling on /mcp
├── retirement.ts      410 responses for retired endpoints
├── favicon.ts         the connector icon at /favicon.ico and /favicon.svg (favicon-data.ts
│                      is generated by `bun run generate-connector-icon`)
├── domain-verification.ts   OpenAI's plugin-directory domain challenge
├── share.ts           legacy shared-team reads
├── mcp-usage.ts       the MCP endpoint with usage recording around it
├── analytics.ts       Analytics Engine writes (connections, requests, tool calls)
├── admin.ts           Cloudflare Access-protected usage API for the site's /admin dashboard
└── admin-freshness.ts how current the stored rankings, ladder statistics and tournaments are
```

`IngestionCoordinator` in `index.ts` is a retired Durable Object stub. It exists only because
an applied migration names the class; removing it needs a `deleted_classes` migration.
`PokemonMCP` (the old per-session object) is a stub for the same reason.

## HTTP endpoints

| Path | Method | Purpose |
|------|--------|---------|
| `/mcp` | POST | Public MCP endpoint, stateless Streamable HTTP with JSON responses, MCP 2026-07-28 and 2025-era (`connector/http.ts`); not origin-gated; 600 req/min per IP via `MCP_RATE_LIMITER` (`mcp-rate-limit.ts`, fails open). `GET` and `DELETE` return 405 |
| `/sse`, `/api/tools` | any | Retired — `410 Gone` (`retirement.ts`) |
| `/health` | GET | Liveness |
| `/favicon.ico`, `/favicon.svg` | GET | The connector icon. Directories show the favicon of the MCP server's own host, so it is served here and not only on the website |
| `/.well-known/openai-apps-challenge` | GET | OpenAI plugin-directory domain verification: returns the `OPENAI_APPS_CHALLENGE` secret as plain text, or 404 while it is unset |
| `/api/team/:id` | GET | Fetch a legacy shared team |
| `/api/team/share` | POST | Retired — `410 Gone` |
| `/api/feedback` | POST | Feedback to R2 and email. No page on the site posts to it any more |
| `/admin/api/{freshness,activity,tools,waits,clients,performance,diagnostics}` | GET | Usage API behind Cloudflare Access, read by the site's `/admin` dashboard. `diagnostics` tests the write and read paths |
| `/` | GET | Server info JSON |

CORS for the non-MCP routes allows `pokemcp.com`, `docs.pokemcp.com` and localhost.

## Data

- **Bundled** (`data/*.ts`): pokedex, moves, learnsets, abilities, items, type chart — from
  Pokémon Showdown, built in at deploy time. It lags Pokémon Champions: Megas and moves added
  only in Champions can be missing. Always normalise names with `toID()`. The Worker bundles
  `learnsets-compact.ts`, generated from `learnsets.ts` by `bun run generate-learnsets`: the full
  table was over half of its startup time. Never import `learnsets.ts` from Worker code.
- **`POKEMON_STATS` KV**: `{format}:_index` (info + name → usage) and `{format}:{pokemonid}`
  per Pokémon, written by `bun run upload-stats`; `{regulation}:_legality` eligible lists,
  written by `upload-champions-legality`. The index does not record which month it is.
  `munchstats:{regulation}:_index` and `munchstats:{regulation}:{pokemonid}` hold the weekly
  in-game rankings, written by `upload-munchstats`. Both uploads also write `{prefix}:_sets`,
  every Pokémon's top spreads, abilities, items and moves in one key: calculations take default
  sets from it (`readSetStats`), so twelve sets cost one read. Without it they read single
  records. Locations keep these keys for a day, and an
  index or eligible list for an hour, so an upload takes that long to show everywhere. The same
  goes for a key found missing: upload a new regulation's data before deploying its entry.
- **`META_DB` D1**: `meta_snapshot` / `usage_snapshot` (one slice per format and month) and
  `tournament_event` / `tournament_team` / `ingestion_job`.

## Tournament ingestion (`tournaments/ingestion.ts`)

Runs daily at 06:00 UTC (production only).

- Reads the whole recent VGC feed from Limitless, newest first, paging back 35 days.
- Keeps completed events with at least 48 players in a Champions regulation. The regulation
  comes from the event's own format code; one the registry does not know yet is still ingested
  under a derived id and label, so results do not freeze when a regulation changes.
- Stores up to 30 new events a run, each with its top cut, in one D1 batch per event.
- Fills in each top-cut Pokémon's ladder usage from the KV index, summing a species' plain and
  Mega entries.
- A rate limit ends the run early; one unreadable event is skipped. The run is recorded in
  `ingestion_job`, which the website reads to decide whether to say "Update delayed".

## Error handling

- Connector tools return `fail(message)`; an unexpected exception becomes a generic tool error
  and is logged with `console.error`.
- Scheduled work rethrows after logging, so a failed run shows as failed in Cloudflare.
