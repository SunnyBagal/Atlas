#!/usr/bin/env bash
# My own stack for T-502: database atlas_ui_t502, API 8502, web 5502, fake model 11502. Runs until $R/stop exists, then removes what it made.
D="$(cd "$(dirname "$0")" && pwd)"; : "${R:?set R to an absolute work folder outside the repository}"; : "${DIST:?set DIST to a vite build without fixtures}"; P=$(cat /Users/sunny/atlas/.data/db-password)
export ATLAS_DB=atlas_ui_t502 ATLAS_DATA=$R/data ATLAS_API_PORT=8502 ATLAS_WEB_PORT=5502 ATLAS_API_URL=http://127.0.0.1:8502 OLLAMA_BASE_URL=http://127.0.0.1:11502
export PGHOST=127.0.0.1 PGPORT=5433 PGUSER=atlas PGPASSWORD=$P; unset ATLAS_DATABASE_URL OPENAI_API_KEY ANTHROPIC_API_KEY
mkdir -p $R/home $R/data $R/shots; rm -f $R/stop $R/up; export HOME=$R/home PYTHONDONTWRITEBYTECODE=1
for p in 8502 5502 11502; do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && { echo "port $p busy"; exit 1; }; done
install -m 600 /Users/sunny/atlas/.data/db-password $R/data/db-password
cd /Users/sunny/atlas/apps/api; PY=.venv/bin/python
createdb atlas_ui_t502 || exit 1
trap 'kill $A $W $N $M 2>/dev/null; wait $A $W $N $M 2>/dev/null; dropdb atlas_ui_t502 && echo dropped' EXIT
psql -XAtq -d atlas_ui_t502 -c 'create extension if not exists vector' || exit 1
node $D/model.mjs 11502 $R/model.log > $R/fake.log 2>&1 & M=$!
$PY -m alembic upgrade head > $R/migrate.log 2>&1 && $PY -m atlas.seed > $R/seed.log 2>&1 || { tail -20 $R/migrate.log $R/seed.log; exit 1; }
$PY -m uvicorn atlas.main:app --host 127.0.0.1 --port 8502 --no-access-log > $R/api.log 2>&1 & A=$!
$PY -m atlas.worker > $R/worker.log 2>&1 & W=$!
node $D/web.mjs $DIST 5502 http://127.0.0.1:8502 > $R/web.log 2>&1 & N=$!
for i in $(seq 60); do (exec 3<>/dev/tcp/127.0.0.1/8502) 2>/dev/null && break; sleep 0.5; done
psql -XAt -d atlas_ui_t502 -c 'select current_database(), (select version_num from alembic_version)'; echo "up: api $A worker $W web $N model $M"; touch $R/up
while [ ! -e $R/stop ]; do sleep 1; done
