#!/usr/bin/env bash
# Prueba de regresión de seguridad (migraciones 0022, 0026-0029, 0034) en un Postgres LOCAL desechable.
# NO usar contra producción. Uso: PGHOST=localhost PGPORT=5432 PGUSER=postgres ./run_security.sh [ruta/a/supabase/migrations]
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"; MIG="${1:-$DIR/../../supabase/migrations}"; DB=t_security
Q="psql -q -v ON_ERROR_STOP=0"
$Q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
$Q -d $DB -f "$DIR/stubs.sql" 2>&1 | grep -i " error"
for f in $(cd "$MIG" && ls 00[01]*.sql 002[0-5]*.sql | sort); do $Q -d $DB -f "$MIG/$f" 2>&1 | grep -i " error" | grep -v "products_unit_type_check\|already exists"; done   # 0001–0025
$Q -d $DB -f "$DIR/fixtures.sql" 2>&1 | grep -i " error"
for n in 0026 0027 0028 0029 0030 0031 0032 0033 0034; do f=$(ls "$MIG"/${n}_*.sql | head -1); psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f" 2>&1 | grep -i " error"; done
# idempotencia: las migraciones nuevas se pueden volver a ejecutar sin error
for n in 0022 0026 0027 0028 0029 0034; do f=$(ls "$MIG"/${n}_*.sql | head -1); psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f" 2>&1 | grep -i " error"; done
echo "(migraciones aplicadas dos veces sin errores si no hay líneas ERROR arriba)"
for t in security_attacks.sql security_other_findings.sql security_legit_flows.sql; do
  echo; echo "################ $t ################"
  psql -d $DB -f "$DIR/$t" 2>&1 | grep -v "^INSERT\|^UPDATE\|^DELETE\|^CREATE\|Output format\|Tuples only"
done
