#!/usr/bin/env bash
# Prueba record_app_error y las columnas de evidencia de país (migración 0032) en un Postgres LOCAL desechable.
# NO usar contra producción. Uso: PGHOST=localhost PGPORT=5432 PGUSER=postgres tests/sql/run_observability.sh [ruta/a/supabase/migrations]
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"; MIG="${1:-$DIR/../../supabase/migrations}"; DB=t_observability
Q="psql -q -v ON_ERROR_STOP=0"
$Q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
$Q -d $DB -f "$DIR/stubs.sql" 2>&1 | grep -i " error"
for f in $(cd "$MIG" && ls 00[01]*.sql 002[0-5]*.sql | sort); do $Q -d $DB -f "$MIG/$f" 2>&1 | grep -i " error" | grep -v "products_unit_type_check\|already exists"; done   # 0001–0025
$Q -d $DB -f "$DIR/fixtures.sql" 2>&1 | grep -i " error"
for n in 0026 0027 0028 0029 0030 0031 0032; do f=$(ls "$MIG"/${n}_*.sql | head -1); psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f" 2>&1 | grep -i " error"; done
psql -d $DB -f "$DIR/tests_app_errors.sql" 2>&1 | grep -v "^INSERT\|^UPDATE\|^DELETE\|^TRUNCATE\|Output format\|Tuples only"
