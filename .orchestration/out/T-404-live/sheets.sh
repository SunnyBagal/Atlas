#!/usr/bin/env bash
# sheets.sh <width> <cols> <shown width> <out> names...: joins live screenshots of one size. Needs R.
w=$1 c=$2 s=$3 o=$4; shift 4; node "$(dirname "$0")/sheet.mjs" "$R/live" "$R/$o.png" "$c" "$s" $(for n in "$@"; do echo "$n-$w"; done)
