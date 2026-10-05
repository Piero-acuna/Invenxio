#!/usr/bin/env bash
# Concurrencia real: N sesiones psql en paralelo sobre la MISMA empresa.
# Uso: ./concurrency.sh <base>   (usa PGHOST/PGPORT/PGUSER del entorno)
DB=${1:?base de datos}
B=bbbbbbbb-0000-0000-0000-000000000003
q() { psql -d "$DB" -At -c "$1"; }

q "update public.subscriptions set status='active',plan='monthly',paid_until='2030-01-01T00:00:00Z' where company_id='$B'" >/dev/null

echo "── 8 cobros DISTINTOS simultáneos (+30 días c/u): esperado 2030-01-01 + 240 d = 2030-08-29"
for i in 1 2 3 4 5 6 7 8; do q "select public.apply_subscription_payment('$B','mercadopago','mp_par_$i',100,'USD',30)" >/dev/null & done; wait
q "select '   resultado: '||to_char(paid_until at time zone 'UTC','YYYY-MM-DD')||'  ('||(select count(*) from public.subscription_payments where company_id='$B' and status='applied')||' pagos aplicados)' from public.subscriptions where company_id='$B'"

echo "── 6 notificaciones DUPLICADAS del MISMO pago simultáneas: esperado +30 una sola vez = 2030-09-28"
for i in 1 2 3 4 5 6; do q "select public.apply_subscription_payment('$B','mercadopago','mp_dup',100,'USD',30)" >/dev/null & done; wait
q "select '   resultado: '||to_char(paid_until at time zone 'UTC','YYYY-MM-DD')||'  (filas del libro para mp_dup: '||(select count(*) from public.subscription_payments where charge_id='mp_dup')||')' from public.subscriptions where company_id='$B'"

echo "── 4 pagos + 4 concesiones de 5 días mezclados: esperado +120 +20 = 2031-02-15"
for i in 1 2 3 4; do
  q "select public.apply_subscription_payment('$B','mercadopago','mp_mix_$i',100,'USD',30)" >/dev/null &
  q "select public.grant_subscription_days('$B',5,'$B','concurrencia $i')" >/dev/null &
done; wait
q "select '   resultado: '||to_char(paid_until at time zone 'UTC','YYYY-MM-DD')||'  (filas de auditoría de esta empresa: '||(select count(*) from public.subscription_audit where company_id='$B')||')' from public.subscriptions where company_id='$B'"
