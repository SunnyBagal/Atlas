#!/usr/bin/env bash
# Builds the web app. Assumes the stack is started separately.
S=/private/tmp/claude-501/s/926855946878/scratchpad; cd /Users/sunny/atlas/apps/web && npx vite build --outDir $S/r/dist --emptyOutDir > $S/r/build.log 2>&1 || { tail -20 $S/r/build.log; exit 1; }
