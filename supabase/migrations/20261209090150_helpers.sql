-- RLS helper functions.
-- SECURITY DEFINER so policies can look up the caller's identity without
-- recursing into the RLS-protected tables. Owned by the migration role
-- (postgres), so the internal reads bypass RLS. search_path is empty and every
-- object is schema-qualified.

create schema if not exists private;

revoke all on schema private from public;

create or replace function private.current_customer_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.customers c
  where c.auth_user_id = auth.uid()
  limit 1
$$;

create or replace function private.current_staff_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id
  from public.staff s
  where s.auth_user_id = auth.uid()
    and s.is_active
  limit 1
$$;

create or replace function private.current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select r.code::text
  from public.staff s
  join public.roles r on r.id = s.role_id
  where s.auth_user_id = auth.uid()
    and s.is_active
  limit 1
$$;

create or replace function private.has_role(p_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_staff_role() = p_role, false)
$$;

create or replace function private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_role('owner')
$$;

create or replace function private.is_receptionist()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_role('receptionist')
$$;

create or replace function private.is_barber()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_role('barber')
$$;

create or replace function private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_staff_id() is not null
$$;
