#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH" PGHOST=127.0.0.1 PGPORT=5433 PGUSER=atlas
data="$PWD/.data"
pg="$data/pg"
running() { pg_ctl -D "$pg" status >/dev/null 2>&1; }
auth() { PGPASSWORD=$(cat "$data/db-password"); export PGPASSWORD; }
case ${1:-} in
  start)
    mkdir -p "$data"
    if [[ ! -f "$pg/PG_VERSION" ]]; then
      [[ -s "$data/db-password" ]] || openssl rand -hex 32 > "$data/db-password"
      initdb -U atlas --auth=scram-sha-256 --pwfile="$data/db-password" --locale=C -E UTF8 -D "$pg"
      printf "\nlisten_addresses='127.0.0.1'\nport=5433\nunix_socket_directories=''\n" >> "$pg/postgresql.conf"
    fi
    if ! running; then pg_ctl -D "$pg" -l "$data/postgres.log" -w start; fi
    auth
    for db in atlas atlas_test; do
      if [[ $(psql -XAt -d postgres -c "SELECT count(*) FROM pg_database WHERE datname='$db'") == 0 ]]; then createdb "$db"; fi
      psql -X -v ON_ERROR_STOP=1 -d "$db" -c 'CREATE EXTENSION IF NOT EXISTS vector'
    done ;;
  status) pg_ctl -D "$pg" status ;;
  stop) if running; then pg_ctl -D "$pg" -w stop -m fast; fi ;;
  backup)
    auth
    out=${2:-"$data/atlas-$(date +%Y%m%d-%H%M%S).dump"}
    [[ ! -e "$out" ]] || { echo "File exists"; exit 1; }
    pg_dump -Fc -f "$out" atlas && echo "$out" ;;
  restore)
    auth
    [[ -f ${2:-} ]] || { echo "Provide backup.dump"; exit 1; }
    read -r -p 'Replace the atlas database? Type atlas to confirm: ' confirm
    [[ "$confirm" == atlas ]]
    pg_restore --clean --if-exists --no-owner --single-transaction -d atlas "$2" ;;
  *) echo 'Usage: scripts/db.sh start|stop|status|backup [path]|restore path'; exit 2 ;;
esac
