#!/usr/bin/env bash
# Starts a throwaway Postgres for the tests and prints its URL.
#
#   export KINGSAUTH_TEST_DATABASE_URL=$(./scripts/test-db.sh)
#   ./scripts/test-db.sh stop
#
# Uses Docker when it is running, otherwise the local Postgres binaries
# (initdb, pg_ctl), run as the postgres user when this shell is root.
set -euo pipefail
port="${KINGSAUTH_TEST_DB_PORT:-54329}"
dir="${KINGSAUTH_TEST_DB_DIR:-/var/tmp/kingsauth-test-pg}"
name="kingsauth-test-pg"

if docker info >/dev/null 2>&1; then
  if [ "${1:-}" = stop ]; then docker rm -f "$name" >/dev/null 2>&1 || true; exit 0; fi
  docker run -d --rm --name "$name" -e POSTGRES_HOST_AUTH_METHOD=trust -p "$port:5432" postgres:16 >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do docker exec "$name" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
  echo "postgres://postgres@localhost:$port/postgres"
  exit 0
fi

bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
[ -n "$bin" ] || bin="$(dirname "$(command -v pg_ctl)")"
run() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }

if [ "${1:-}" = stop ]; then run "'$bin/pg_ctl' -D '$dir' stop -m fast" >/dev/null 2>&1 || true; rm -rf "$dir"; exit 0; fi
if ! run "'$bin/pg_ctl' -D '$dir' status" >/dev/null 2>&1; then
  if [ ! -f "$dir/PG_VERSION" ]; then
    mkdir -p "$dir"
    [ "$(id -u)" = 0 ] && chown postgres "$dir"
    run "'$bin/initdb' -D '$dir' -U postgres --auth=trust" >/dev/null
  fi
  run "'$bin/pg_ctl' -D '$dir' -o '-p $port -k /tmp -c fsync=off' -l '$dir/log' -w start" >/dev/null
fi
echo "postgres://postgres@localhost:$port/postgres"
