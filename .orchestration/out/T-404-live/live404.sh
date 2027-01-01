#!/usr/bin/env bash
# My own stack for T-404: database atlas_ui_t404, API 8014, web 5194. Runs until $R/stop exists, then removes what it made.
D="$(cd "$(dirname "$0")" && pwd)"; : "${R:?set R to an absolute work folder outside the repository}"; : "${DIST:?set DIST to a vite build without fixtures}"; P=$(cat /Users/sunny/atlas/.data/db-password)
export ATLAS_DB=atlas_ui_t404 ATLAS_DATA=$R/data ATLAS_API_PORT=8014 ATLAS_WEB_PORT=5194 ATLAS_API_URL=http://127.0.0.1:8014
export PGHOST=127.0.0.1 PGPORT=5433 PGUSER=atlas PGPASSWORD=$P; unset ATLAS_DATABASE_URL OPENAI_API_KEY ANTHROPIC_API_KEY
mkdir -p $R/home $R/data $R/shots; rm -f $R/stop $R/up; export HOME=$R/home PYTHONDONTWRITEBYTECODE=1
for p in 8014 5194; do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && { echo "port $p busy"; exit 1; }; done
ln -sf /Users/sunny/atlas/.data/db-password $R/data/db-password
cd /Users/sunny/atlas/apps/api; PY=.venv/bin/python
createdb atlas_ui_t404 && psql -XAtq -d atlas_ui_t404 -c 'create extension if not exists vector' || exit 1
trap 'kill $A $W $N 2>/dev/null; wait $A $W $N 2>/dev/null; dropdb atlas_ui_t404 && echo dropped' EXIT
$PY -m alembic upgrade head > $R/migrate.log 2>&1 && $PY -m atlas.seed > $R/seed.log 2>&1 || { tail -20 $R/migrate.log $R/seed.log; exit 1; }
$PY -m uvicorn atlas.main:app --host 127.0.0.1 --port 8014 --no-access-log > $R/api.log 2>&1 & A=$!
$PY -m atlas.worker > $R/worker.log 2>&1 & W=$!
node $D/web.mjs $DIST 5194 http://127.0.0.1:8014 > $R/web.log 2>&1 & N=$!
for i in $(seq 60); do (exec 3<>/dev/tcp/127.0.0.1/8014) 2>/dev/null && break; sleep 0.5; done
psql -XAt -d atlas_ui_t404 -c 'select current_database()'; echo "up: api $A worker $W web $N"; touch $R/up
while [ ! -e $R/stop ]; do sleep 1; done
