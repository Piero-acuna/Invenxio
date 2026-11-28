-- ─────────────────────────────────────────────────────────────────────────────
-- 0057_max_employees_backstop.sql                                    (auditoría L-05)
-- Respaldo duro del tope de empleados por empresa. api/create-employee.js aplica el tope "de negocio" (50 activos por
-- defecto, configurable) con un mensaje claro; este trigger impide, aunque ese chequeo se salte o dos solicitudes
-- simultáneas lo esquiven, que una empresa acumule más de 200 perfiles de empleado en total. Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.enforce_max_employees()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.role = 'empleado'
     and (select count(*) from public.users where company_id = new.company_id and role = 'empleado') >= 200 then
    raise exception 'Se alcanzó el máximo de empleados por empresa.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_max_employees() from public, anon, authenticated;

drop trigger if exists users_max_employees on public.users;
create trigger users_max_employees
  before insert on public.users
  for each row execute function public.enforce_max_employees();
