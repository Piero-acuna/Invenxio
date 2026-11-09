-- ─────────────────────────────────────────────────────────────────────────────
-- 0038_advisor_hardening_deny_policies.sql
--
-- Resuelve los avisos del linter de Supabase (security):
--  • rls_enabled_no_policy (INFO, 7 tablas): son tablas de uso EXCLUSIVO del
--    backend (service_role, que ignora RLS). Se declara la intención con una
--    política explícita "denegar todo" para anon/authenticated, en vez de
--    depender de un silencio ambiguo.
--  • touch_company_activity() es una función de TRIGGER: nadie debe poder
--    llamarla por /rest/v1/rpc.
-- Idempotente. No cambia ningún comportamiento de la app.
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'account_deletion_log','app_errors','company_activity','complaints',
    'platform_admins','rate_limits','subscription_audit'
  ]
  loop
    if to_regclass('public.'||t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists deny_all_client_access on public.%I', t);
      execute format(
        'create policy deny_all_client_access on public.%I as restrictive for all to anon, authenticated using (false) with check (false)', t);
    end if;
  end loop;
end $$;

revoke all on function public.touch_company_activity() from public, anon, authenticated;
