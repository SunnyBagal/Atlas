#!/usr/bin/env bash
# run.sh f g h: builds the web app into $DIST, then runs the named parts side by side. Needs R and DIST.
cd "$(dirname "$0")"; (cd /Users/sunny/atlas/apps/web && npx vite build --outDir "$DIST" --emptyOutDir > "$R/build.log" 2>&1) || { tail -20 "$R/build.log"; exit 1; }
export HOME=$R/home; for p in "$@"; do node live404.mjs $p > "$R/part-$p.log" 2>&1 & done; wait; for p in "$@"; do echo "== $p"; cat "$R/part-$p.log"; done
