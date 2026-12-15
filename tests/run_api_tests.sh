#!/bin/sh
# Runs tests/api_test.php against the real PHP endpoints, backed by a throwaway SQLite copy of
# the schema (tests/schema_sqlite.sql). For local checks only; Codd uses MySQL.
#   sh tests/run_api_tests.sh
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DB=$(mktemp -t elf_api_test).sqlite
PORT=${PORT:-8765}

php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec(file_get_contents($argv[2]));' "$DB" "$ROOT/tests/schema_sqlite.sql"

PUZZLE_DB_DRIVER=sqlite PUZZLE_DB_PATH="$DB" PUZZLE_ALLOW_SIMULATION=1 \
  php -S 127.0.0.1:$PORT -t "$ROOT" >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; rm -f "$DB"' EXIT
sleep 1

API_BASE="http://127.0.0.1:$PORT/api/" php "$ROOT/tests/api_test.php"
