-- ─────────────────────────────────────────────────────────────────────────────
-- 0055_must_change_password_server_side.sql                          (auditoría L-01)
--
-- Antes, "el empleado debe cambiar la contraseña temporal" vivía en
-- auth.users.user_metadata.must_change_password, que el PROPIO usuario puede editar con
-- supabase.auth.updateUser({ data: ... }): la marca era solo de interfaz.
--
-- Ahora:
--   1. La marca vive en public.users.must_change_password. Nadie desde el navegador puede escribirla
--      (el trigger enforce_users_update la protege; el Dueño tampoco).
--   2. Se enciende SOLO desde el servidor: require_password_change(uid) (solo service_role), que además
--      guarda una huella de la contraseña temporal (tabla privada, sin acceso desde el cliente).
--   3. Se apaga SOLO con complete_password_change(), que exige que la contraseña de auth.users haya
--      cambiado de verdad respecto a esa huella. Editar metadatos o llamar a la función sin cambiar la
--      contraseña no sirve.
--   4. Mientras la marca esté encendida, has_perm() devuelve false para ese empleado: aunque modifique el
--      cliente y siga usando la contraseña temporal, no puede leer ni escribir datos del negocio.
--   5. Las cuentas que ya estaban pendientes (marca en user_metadata) se migran aquí.
-- Idempotente.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.users
  add column if not exists must_change_password boolean not null default false;

-- Huella de la contraseña temporal. RLS activa y SIN políticas, y sin privilegios para anon/authenticated:
-- solo las funciones SECURITY DEFINER de abajo (y service_role) la tocan.
create table if not exists public.pending_password_changes (
  user_id uuid primary key references public.users(id) on delete cascade,
  fp      text not null,
  created_at timestamptz not null default now()
);
alter table public.pending_password_changes enable row level security;
revoke all on public.pending_password_changes from anon, authenticated;

-- Huella (no reversible) del hash de contraseña actual de un usuario.
create or replace function public._password_fingerprint(p_uid uuid)
returns text
language plpgsql security definer stable
set search_path = public, pg_temp
as $$
declare
  v_hash text;
begin
  select encrypted_password into v_hash from auth.users where id = p_uid;
  return encode(sha256(convert_to(coalesce(v_hash, ''), 'utf8')), 'hex');
end;
$$;
revoke all on function public._password_fingerprint(uuid) from public, anon, authenticated;

-- Enciende la marca (solo backend). La llama api/create-employee.js tras crear al empleado.
create or replace function public.require_password_change(p_uid uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform set_config('app.password_flag_write', '1', true);
  update public.users set must_change_password = true where id = p_uid;
  if not found then
    raise exception 'Usuario no encontrado.';
  end if;
  insert into public.pending_password_changes (user_id, fp)
    values (p_uid, public._password_fingerprint(p_uid))
    on conflict (user_id) do update set fp = excluded.fp, created_at = now();
end;
$$;
revoke all on function public.require_password_change(uuid) from public, anon, authenticated;
grant execute on function public.require_password_change(uuid) to service_role;

-- Apaga la marca del usuario que llama, solo si su contraseña cambió de verdad. Devuelve true si la apagó.
create or replace function public.complete_password_change()
returns boolean
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_fp  text;
begin
  if v_uid is null then
    raise exception 'No autorizado.';
  end if;
  if not coalesce((select must_change_password from public.users where id = v_uid), false) then
    return false;                       -- nada pendiente (p. ej. recuperación de contraseña)
  end if;
  select fp into v_fp from public.pending_password_changes where user_id = v_uid;
  if v_fp is not null and v_fp = public._password_fingerprint(v_uid) then
    raise exception 'Todavía no cambiaste la contraseña temporal.' using errcode = 'P0001';
  end if;
  perform set_config('app.password_flag_write', '1', true);
  update public.users set must_change_password = false where id = v_uid;
  delete from public.pending_password_changes where user_id = v_uid;
  return true;
end;
$$;
revoke all on function public.complete_password_change() from public, anon;
grant execute on function public.complete_password_change() to authenticated;

-- El trigger de users: la marca solo cambia desde las funciones de arriba (que fijan la variable de sesión).
create or replace function public.enforce_users_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.id <> old.id then
    raise exception 'No se puede cambiar el id de un usuario.';
  end if;
  if new.company_id <> old.company_id then
    raise exception 'No se puede mover un usuario a otra empresa.';
  end if;
  if new.role <> old.role then
    raise exception 'No se puede cambiar el rol de un usuario.';
  end if;
  if new.name <> old.name or new.email <> old.email then
    raise exception 'Este canal solo puede actualizar permissions/active.';
  end if;
  if new.must_change_password is distinct from old.must_change_password
     and coalesce(current_setting('app.password_flag_write', true), '') <> '1' then
    raise exception 'La marca de cambio de contraseña no se puede modificar así.';
  end if;
  if new.permissions <> old.permissions then
    if jsonb_typeof(new.permissions) <> 'object' then
      raise exception 'permissions debe ser un objeto.';
    end if;
    if not (select coalesce(bool_and(key = any(public.valid_permission_keys())), true)
            from jsonb_object_keys(new.permissions) as key) then
      raise exception 'permissions contiene una clave inválida.';
    end if;
    if exists (select 1 from jsonb_each(new.permissions) e where jsonb_typeof(e.value) <> 'boolean') then
      raise exception 'Todos los valores de permissions deben ser true/false.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- Control real: un empleado con la marca encendida no tiene ningún permiso (el Dueño no se ve afectado).
create or replace function public.has_perm(target_company uuid, perm_key text)
returns boolean
language sql security definer stable
set search_path = public
as $$
  select public.is_owner(target_company)
      or (
        public.is_same_company(target_company)
        and not coalesce((select must_change_password from public.users where id = auth.uid()), false)
        and coalesce(
          (select (permissions -> perm_key)::boolean from public.users where id = auth.uid()),
          false
        )
      );
$$;

-- Migración de cuentas que ya estaban pendientes (marca antigua en user_metadata). Solo si el esquema auth
-- tiene esas columnas (en Supabase sí; en bases de prueba mínimas se omite).
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'raw_user_meta_data')
     and exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'encrypted_password') then
    perform set_config('app.password_flag_write', '1', true);
    update public.users u set must_change_password = true
      from auth.users a
      where a.id = u.id and u.role = 'empleado' and a.raw_user_meta_data ->> 'must_change_password' = 'true';
    insert into public.pending_password_changes (user_id, fp)
      select u.id, public._password_fingerprint(u.id) from public.users u where u.must_change_password
      on conflict (user_id) do nothing;
  end if;
end $$;
