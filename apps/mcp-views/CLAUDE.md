# MCP Apps views

Interactive HTML that MCP Apps hosts (Claude, ChatGPT, VS Code and others) render beside a
connector tool's result. The Worker serves each view as a `ui://` resource; this package only
builds them. The design and the phase plan are in the "MCP Apps phase: design and scope" doc.

```
src/shared/          host (the MCP Apps protocol: postMessage JSON-RPC with the host), useMcpApp
                     (connect, receive the tool result and arguments, apply host theme), theme,
                     serverTool (recalculate through the host, tell the model), base.css (host
                     CSS variables with light/dark fallbacks)
src/views/<name>/    one view: index.html + main.tsx (host wiring) + a pure component + its CSS,
                     a fixture (a real tool result), tests, and preview.tsx (its preview states)
src/preview/         renders each view's preview.tsx with fixtures, no host: `bun run preview`,
                     then http://localhost:5180/preview.html?view=type-chart&theme=dark
build.ts             builds every view to one HTML file and writes src/connector/views/view-html.ts
```

- `bun run build` (or `bun run build:views` from the repo root) typechecks, builds and rewrites
  the generated module. Commit it with the view change; CI fails when it is stale.
- Preact, not React: the same API at a fraction of the size.
- The HTML stays readable, because directory reviewers read it. Claude's review sent back the
  minified build (December 2026: it couldn't read the pages and asks that code not be
  scrambled). So: no minification, Preact bundled from its own source, and `build.ts` fails on
  a line over 2,000 characters. Keep views small: `build.ts`
  fails a view over 192 KB or all of them over 768 KB (Claude allows 2 MB in all).
- The views don't bundle the MCP Apps SDK (`@modelcontextprotocol/ext-apps`). Its `App` brings
  the MCP client SDK and zod, about 600 KB a view, including zod's "credit card number" format
  messages, which read as payment code to a reviewer. `src/shared/host.ts` speaks the same
  protocol in about 300 lines. The SDK stays a dev dependency: `host.test.ts` runs the bridge
  against its host side (`AppBridge`), so check that test still passes after an SDK upgrade, and
  copy any new protocol message the views need from its `dist/src/app.js`. `built-views.test.ts`
  loads the generated `view-html.ts` in jsdom and drives each page as a host would: the one test
  of the production build (Preact aliases included), so rebuild before running it.
- A view renders from its tool's `structuredContent` only and never fetches data on load. The
  tool's output schema in `src/connector/tools.ts` is the view's contract.
- Render text through Preact only. No `innerHTML`, `dangerouslySetInnerHTML`, `insertAdjacentHTML`
  or `document.write`: results echo user-typed names. Every view has a test that feeds it markup.
- Load nothing from another origin. Scripts and styles are inlined by `vite-plugin-singlefile`,
  and the resource's CSP lists are empty.
- Interactive views (`speed-ladder`, `damage-calc`) recalculate by calling their own public tool
  through the host: main.tsx builds `makeRecalculate` and `makeTellModel` (src/shared/serverTool.ts)
  and passes them to the component. Without host support for server tools, or without the call's
  arguments, the component renders read-only and stays complete. Apply only the newest response,
  keep the last good result on failure, and after every change tell the model in one standalone
  sentence what the user now sees.
- Style with the host's CSS variables (`--color-text-primary`, `--color-background-danger`, ...).
  Every state reads in words as well as colour (DESIGN.md).
- Check both themes at a chat-column width (about 700 px) before committing: the preview page plus
  a Playwright screenshot is enough.

## Adding a view

1. Add `src/views/<name>/` (copy `type-chart/`, or `speed-ladder/` for an interactive view), a
   fixture from a real tool result, tests, and `preview.tsx` exporting `preview(params)`.
2. Add its title and description to `VIEW_INFO` in `src/connector/views/index.ts`, and set
   `view: "<name>"` on the tool in `src/connector/tools.ts`.
3. `bun run build`, then `bun run test` at the repo root (`mcp-http.test.ts` covers the wiring).
4. Try it in a real host against staging, where `MCP_APPS` is "on".

## Turning views on in production

Production enabled all five views on December 13, 2026 after automated checks and staging
smoke tests under an approved release exception. Claude's directory review approved the listing with
the views on December 16, 2026, after PR #167 made the pages readable. Host checks so far: the
Speed ladder renders in Claude (web) and its Trick Room toggle works. Still unchecked: a
recalculation through Claude (Tailwind or a damage-calc toggle, then a follow-up question that
should quote the new numbers), and every view in ChatGPT and VS Code. Run
`node --import tsx scripts/smoke-views.ts <MCP URL>` against staging and production to verify
both protocol generations and the deployed HTML.

For future releases:

1. No directory review of the current listing is in progress. Views change what reviewers see,
   and a new view or a change to a view's HTML is something they read (keep it readable).
2. Each of the five views has been tried against staging (`MCP_APPS` is "on" there) in Claude
   (web or desktop), ChatGPT and VS Code: it renders inline in both themes, the text answer is
   still complete, and in the Speed ladder and damage calculator a change recalculates and the
   model's next reply quotes the new numbers. Where a host can't call tools, the interactive
   views should show read-only, not broken. Note any host that diverges.
3. Flip the variable in a PR (a sensitive path, so the usual reviews), merge, and confirm with an
   MCP client that `tools/list` carries `_meta.ui` and `resources/read` returns each view.
4. Update the directory listings (Claude, ChatGPT, MCP Registry `server.json` version) and the
   review video if they describe the connector as text-only.

Turning the flag off again doesn't remove views a host has already cached (see `src/CLAUDE.md`).
