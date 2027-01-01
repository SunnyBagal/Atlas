#!/usr/bin/env bash
S=/private/tmp/claude-501/s/926855946878/scratchpad; cd $S/live; export ALL=1 PDFS=$S/r/pdf
for i in $(seq 60); do [ -e $S/r/up ] && break; sleep 0.5; done; [ -e $S/r/up ] || { echo "stack is not up"; exit 1; }
for p in "$@"; do node live403.mjs $p > $S/r/$p.log 2>&1 & [ $p = a ] && sleep 2; done; wait; for p in "$@"; do echo "== $p"; cut -c1-330 $S/r/$p.log; done
