-- Phase 7 T1 database invariants: the WhatsApp bot session table, its
-- service-role-only access and the A11 handoff reference rows.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase7_t1_whatsapp_bot.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- (a) The table exists with RLS on.
do $$
begin
  if to_regclass('public.whatsapp_bot_sessions') is null then
    raise exception 'FAIL: whatsapp_bot_sessions is missing';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.whatsapp_bot_sessions'::regclass) then
    raise exception 'FAIL: row-level security is not enabled';
  end if;

  raise notice 'PASS: bot session table exists with RLS enabled';
end;
$$;

-- (b) Browser roles have no access; service_role can read and write.
do $$
begin
  if has_table_privilege('anon', 'public.whatsapp_bot_sessions', 'select')
     or has_table_privilege('authenticated', 'public.whatsapp_bot_sessions', 'select')
     or has_table_privilege('anon', 'public.whatsapp_bot_sessions', 'insert')
     or has_table_privilege('authenticated', 'public.whatsapp_bot_sessions', 'insert') then
    raise exception 'FAIL: a browser role can reach the bot session table';
  end if;

  if not has_table_privilege('service_role', 'public.whatsapp_bot_sessions', 'select')
     or not has_table_privilege('service_role', 'public.whatsapp_bot_sessions', 'insert')
     or not has_table_privilege('service_role', 'public.whatsapp_bot_sessions', 'update') then
    raise exception 'FAIL: service_role cannot use the bot session table';
  end if;

  raise notice 'PASS: bot sessions are service-role only';
end;
$$;

-- (c) One session per phone hash, valid states only.
insert into public.whatsapp_bot_sessions (phone_hash, state, last_inbound_at, expires_at)
values (repeat('a', 64), 'menu', now(), now() + interval '30 minutes');

do $$
begin
  begin
    insert into public.whatsapp_bot_sessions (phone_hash, state, last_inbound_at, expires_at)
    values (repeat('a', 64), 'menu', now(), now() + interval '30 minutes');
    raise exception 'FAIL: a duplicate phone_hash was accepted';
  exception when unique_violation then
    null;
  end;

  begin
    insert into public.whatsapp_bot_sessions (phone_hash, state, last_inbound_at, expires_at)
    values (repeat('b', 64), 'not-a-state', now(), now() + interval '30 minutes');
    raise exception 'FAIL: an invalid state was accepted';
  exception when check_violation then
    null;
  end;

  begin
    insert into public.whatsapp_bot_sessions (phone_hash, state, last_inbound_at, expires_at)
    values ('not-a-hash', 'menu', now(), now() + interval '30 minutes');
    raise exception 'FAIL: a non-hash phone key was accepted';
  exception when check_violation then
    null;
  end;

  raise notice 'PASS: phone hash is unique and state/format are constrained';
end;
$$;

-- (d) The A11 handoff template and rule are seeded and linked.
do $$
declare
  v_rule public.automation_rules;
begin
  select * into v_rule from public.automation_rules where code = 'a11_whatsapp_bot_handoff';

  if not found then
    raise exception 'FAIL: the A11 handoff rule is missing';
  end if;

  if v_rule.template_id is null then
    raise exception 'FAIL: the A11 handoff rule has no template';
  end if;

  if not exists (
    select 1 from public.message_templates
    where id = v_rule.template_id
      and code = 'a11_whatsapp_bot_handoff'
      and language = 'en'
      and is_active
  ) then
    raise exception 'FAIL: the A11 handoff template is not active';
  end if;

  raise notice 'PASS: A11 handoff rule and template are seeded';
end;
$$;

rollback;
