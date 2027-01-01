#!/usr/bin/env bash
# T-403 stack: database atlas_ui_t403, API 8403, web 5403. Runs until $R/stop exists, then removes what it made.
D="$(cd "$(dirname "$0")" && pwd)"; R=/private/tmp/claude-501/s/926855946878/scratchpad/r; P=$(cat /Users/sunny/atlas/.data/db-password)
export ATLAS_DB=atlas_ui_t403 ATLAS_TEST_DB=atlas_ui_t403 ATLAS_DATA=$R/data ATLAS_API_PORT=8403 ATLAS_WEB_PORT=5403 ATLAS_API_URL=http://127.0.0.1:8403 OLLAMA_BASE_URL=http://127.0.0.1:9
export PGHOST=127.0.0.1 PGPORT=5433 PGUSER=atlas PGPASSWORD=$P; unset ATLAS_DATABASE_URL OPENAI_API_KEY ANTHROPIC_API_KEY
for i in $(seq 60); do [ -z "$(psql -XAtq -d postgres -c "select 1 from pg_database where datname='atlas_ui_t403'")" ] && break; sleep 0.5; done
mkdir -p $R/home $R/data $R/shots $R/dist; rm -f $R/stop $R/up; export HOME=$R/home PYTHONDONTWRITEBYTECODE=1
for p in 8403 5403; do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && { echo "port $p busy"; exit 1; }; done
install -m 600 /Users/sunny/atlas/.data/db-password $R/data/db-password
cd /Users/sunny/atlas/apps/api; PY=.venv/bin/python
createdb atlas_ui_t403 && psql -XAtq -d atlas_ui_t403 -c 'create extension if not exists vector' || exit 1
trap 'kill $A $W $N 2>/dev/null; wait $A $W $N 2>/dev/null; dropdb atlas_ui_t403 && echo dropped' EXIT
$PY -m alembic upgrade head > $R/migrate.log 2>&1 && $PY -m atlas.seed > $R/seed.log 2>&1 || { tail -20 $R/migrate.log $R/seed.log; exit 1; }
$PY -m uvicorn atlas.main:app --host 127.0.0.1 --port 8403 --no-access-log > $R/api.log 2>&1 & A=$!
$PY $D/worker403.py > $R/worker.log 2>&1 & W=$!
node $D/web.mjs $R/dist 5403 http://127.0.0.1:8403 > $R/web.log 2>&1 & N=$!
for i in $(seq 60); do (exec 3<>/dev/tcp/127.0.0.1/8403) 2>/dev/null && break; sleep 0.5; done
psql -XAt -d atlas_ui_t403 -c 'select current_database()'; echo "up: api $A worker $W web $N"; touch $R/up
while [ ! -e $R/stop ]; do sleep 1; done
