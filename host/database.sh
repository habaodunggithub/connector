#!/usr/bin/env bash
set -euo pipefail
umask 077

state="${XDG_DATA_HOME:-$HOME/.local/share}/connector/postgresql"
data="$state/data"
socket="$state/run"
port=5432
owner="$(id -un)"
control() { pg_ctl -D "$data" "$@"; }
sql() { psql -X -w -h "$socket" -p "$port" -U "$owner" -v ON_ERROR_STOP=1 "$@"; }

case "${1:-status}" in
  status)
    if ! command -v pg_ctl >/dev/null; then
      printf '{"state":"missing"}\n'
    elif [[ ! -f "$data/PG_VERSION" ]]; then
      printf '{"state":"uninitialized"}\n'
    elif control status >/dev/null 2>&1 && pg_isready -q -h "$socket" -p "$port" -d postgres; then
      printf '{"state":"ready","port":5432,"database":"personal","user":"connector_user"}\n'
    else
      printf '{"state":"stopped"}\n'
    fi
    ;;
  setup)
    install -d -m 700 "$state" "$socket" "$state/backups"
    if [[ ! -f "$data/PG_VERSION" ]]; then
      initdb -D "$data" -U "$owner" --auth-local=peer --auth-host=scram-sha-256 --locale=C -E UTF8
    fi
    "$0" start
    sql -d postgres <<'SQL'
SELECT 'CREATE ROLE connector_user LOGIN' WHERE NOT EXISTS
  (SELECT 1 FROM pg_roles WHERE rolname = 'connector_user') \gexec
SELECT 'CREATE DATABASE personal OWNER connector_user' WHERE NOT EXISTS
  (SELECT 1 FROM pg_database WHERE datname = 'personal') \gexec
SQL
    ;;
  start)
    [[ -f "$data/PG_VERSION" ]] || { echo "Run connector-db setup first." >&2; exit 1; }
    if ! control status >/dev/null 2>&1; then
      printf -v options -- '-h 127.0.0.1 -p %s -k %q' "$port" "$socket"
      control -l "$state/postgresql.log" -w start -o "$options"
    fi
    ;;
  stop)
    if control status >/dev/null 2>&1; then control -w -m fast stop; fi
    ;;
  password)
    sql -d postgres -c '\password connector_user'
    ;;
  backup)
    install -d -m 700 "$state/backups"
    file="$(mktemp "$state/backups/.personal-$(date +%Y%m%d-%H%M%S)-XXXXXX")"
    trap 'if [[ -n "$file" ]]; then unlink "$file"; fi' EXIT
    pg_dump -w -h "$socket" -p "$port" -U "$owner" -Fc -f "$file" personal
    backup="$state/backups/${file##*/.}.dump"
    ln -- "$file" "$backup"
    unlink "$file"
    file=""
    printf '%s\n' "$backup"
    ;;
  *)
    echo "Usage: connector-db {setup|start|stop|status|password|backup}" >&2
    exit 2
    ;;
esac
