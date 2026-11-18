-- ─────────────────────────────────────────────────────────────────────────────
-- 0046_restore_touch_company_activity.sql
-- 0038 revocó EXECUTE a `authenticated` creyendo que era una función de trigger, pero es el
-- "latido" que el navegador llama al abrir la app (AuthContext → rpc("touch_company_activity")).
-- Sin permiso el navegador recibía 403 y la actividad de empresas que solo consultan no se
-- registraba (riesgo para la limpieza por inactividad). Solo actúa sobre la empresa del propio
-- usuario (auth.uid()), por eso es seguro exponerla. Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
revoke all on function public.touch_company_activity() from public, anon;
grant execute on function public.touch_company_activity() to authenticated;
