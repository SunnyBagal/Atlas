#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
# Optional settings. Values already set in the environment win over .env.
if [[ -f .env ]]; then
  while IFS='=' read -r key value || [[ -n $key ]]; do
    if [[ $key =~ ^[A-Z_]+$ && -z ${!key+x} ]]; then export "$key=$value"; fi
  done < .env
fi
export ATLAS_WEB_PORT=${ATLAS_WEB_PORT:-5173} ATLAS_API_PORT=${ATLAS_API_PORT:-8000}
export ATLAS_API_URL="http://127.0.0.1:$ATLAS_API_PORT"
if [[ ! -x apps/web/node_modules/.bin/vite ]]; then (cd apps/web && pnpm install --frozen-lockfile); fi
(cd apps/api && uv sync --locked --extra lab)
exec apps/api/.venv/bin/python scripts/dev.py
