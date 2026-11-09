#!/usr/bin/env bash
# Prueba la migración 0030 en un Postgres LOCAL desechable (stubs de Supabase). NO usar contra producción.
# Uso: PGHOST=localhost PGPORT=5432 PGUSER=postgres ./run.sh [ruta/a/supabase/migrations]
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"; MIG="${1:-$DIR/../../supabase/migrations}"; DB=t_billing
Q="psql -q -v ON_ERROR_STOP=0"
$Q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
$Q -d $DB -f "$DIR/stubs.sql" 2>&1 | grep -i error
for f in $(cd "$MIG" && ls 00[01]*.sql 002[0-5]*.sql | sort); do $Q -d $DB -f "$MIG/$f" 2>&1 | grep -i error | grep -v "products_unit_type_check\|already exists"; done   # 0001–0025
$Q -d $DB -f "$DIR/fixtures.sql" 2>&1 | grep -i error
for f in 0026_close_open_join_company.sql 0027_enforce_subscription_on_writes.sql 0028_lock_product_columns_and_invoice_counters.sql 0029_server_side_actor_and_cancel_authorization.sql 0030_subscription_payments_and_audited_grants.sql 0037_culqi_only_peru_hardening.sql; do
  psql -q -v ON_ERROR_STOP=1 -d $DB -f "$MIG/$f" 2>&1 | grep -i error; done
psql -d $DB -f "$DIR/tests_sql.sql" 2>&1 | grep -v "^UPDATE\|^INSERT\|^DELETE\|Output format\|Tuples only"
echo; echo "################ CONCURRENCIA REAL ################"
PSQL_DB=$DB bash "$DIR/concurrency.sh" $DB
