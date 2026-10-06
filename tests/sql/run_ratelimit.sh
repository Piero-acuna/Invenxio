#!/usr/bin/env bash
# Prueba public.rate_limit_hit (migración 0031) en un Postgres LOCAL desechable. NO usar contra producción.
# Uso: PGHOST=localhost PGPORT=5432 PGUSER=postgres tests/sql/run_ratelimit.sh [ruta/a/supabase/migrations]
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"; MIG="${1:-$DIR/../../supabase/migrations}"; DB=t_ratelimit
Q="psql -q -v ON_ERROR_STOP=0"
$Q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
$Q -d $DB -f "$DIR/stubs.sql" 2>&1 | grep -i error
psql -q -v ON_ERROR_STOP=1 -d $DB -f "$MIG/0031_shared_rate_limits.sql" 2>&1 | grep -i error     # no depende de otras tablas
psql -d $DB -f "$DIR/tests_ratelimit.sql" 2>&1 | grep -v "^INSERT\|^UPDATE\|^DELETE\|Output format\|Tuples only"
echo; echo "Concurrencia real (módulo Node + esta función): DATABASE_URL=postgres://…/$DB node --test tests/api/rateLimit.pg.itest.mjs   (requiere: npm i -D pg)"
