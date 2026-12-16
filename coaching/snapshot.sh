#!/usr/bin/env bash
# Read only the public eligibility list and top-cut sheets. No trainer names.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p coaching/.cache
tmp=$(mktemp -d "$PWD/coaching/.cache/refresh.XXXXXXXX")
node_modules/.bin/wrangler kv key get champions-regmd:_legality --binding POKEMON_STATS --env production --remote --text > "$tmp/legal.json"
node_modules/.bin/wrangler d1 execute pokemcp-meta-history --env production --remote --json --command "SELECT e.name, regulation_id, event_id, event_date, placing, team_json FROM tournament_team t JOIN tournament_event e ON t.event_id=e.id WHERE (regulation_id='champions-regmd' OR (regulation_id='champions-regmc' AND upper(e.name) LIKE '%REG M-D%')) AND event_date >= '2026-12-02' AND event_date < '2027-03-03' AND placing<=8 ORDER BY event_date DESC,event_id,placing LIMIT 160" > "$tmp/events.json"
node -e 'const [l,e]=process.argv.slice(1).map(f=>require(f));if(l.regulationId!=="champions-regmd"||!l.pokemon.includes("Heatran")||!e[0].results.length)throw Error("M-D data unavailable"); console.log(l.fetchedAt,l.pokemon.length,e[0].results.length)' "$tmp/legal.json" "$tmp/events.json"
ln -s "$tmp" "$tmp/snapshot"
node -e 'require("node:fs").renameSync(process.argv[1],process.argv[2])' "$tmp/snapshot" coaching/.cache/snapshot
