#!/usr/bin/env bash
# Build from immutable Git objects. Never change the adjacent working tree.
set -euo pipefail
cd "$(dirname "$0")/.."
lab=${CHAMPIONS_LAB:-../champions-lab}
engine="$lab/packages/champions-mcp/vendor/pokemon-showdown"
revision=c09cc57064f107b84f156f72510e05e98fd66430
sha=7aa073fb2e466ad984fa24619312f87e42543a46
mkdir -p coaching/.cache
root=$(mktemp -d "$PWD/coaching/.cache/build.XXXXXXXX")
git -C "$lab" archive "$revision" packages/champions-mcp/src packages/champions-mcp/package.json bun.lock package.json | tar -xf - -C "$root"
(cd "$root" && bun install --frozen-lockfile --ignore-scripts)
pkg="$root/packages/champions-mcp"
dest="$pkg/vendor/pokemon-showdown"
mkdir -p "$dest"
git -C "$engine" archive "$sha" | tar -xf - -C "$dest"
(cd "$dest" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --omit=optional && npm install --no-save --ignore-scripts --omit=dev --omit=optional --no-audit --no-fund "@esbuild/$(node -p 'process.platform+"-"+process.arch')@$(node -p 'require("esbuild/package.json").version')" && node build)
sed -i.bak 's/gen9championsvgc2026regmc/gen9championsvgc2026regmd/g' "$pkg/src/showdown.ts"
printf '%s\n' "$sha" > "$pkg/vendor/SHOWDOWN_SHA"
printf '%s\n' "$revision" > "$pkg/LAB_SHA"
ln -s "$pkg" "$root/current"
node -e 'require("node:fs").renameSync(process.argv[1],process.argv[2])' "$root/current" coaching/.cache/current
node_modules/.bin/tsc --strict --module esnext --moduleResolution bundler --target es2022 --types node --skipLibCheck --declaration --emitDeclarationOnly --outDir coaching/.cache/lab-types --rootDir coaching/.cache/current/src coaching/.cache/current/src/{pilot/session,pilot/heuristic-pilot,pilot/search-candidates,pilot/search-eval,pilot/search-pilot,replays/inner,replays/split,replays/states,sim/heuristic-player,stats,team}.ts
