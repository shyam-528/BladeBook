-- Phase 5 T1 database invariants: the outbox claim function, the new
-- worker columns and the service-role-only grant.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase5_t1_outbox_worker.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.
--
-- True concurrent claims (two sessions, FOR UPDATE SKIP LOCKED) need two
-- connections; the Vitest worker tests cover the double-send race with two
-- workers, and the function is the standard SELECT ... FOR UPDATE SKIP LOCKED
-- pattern.

\set ON_ERROR_STOP on

begin;

-- Fixtures -------------------------------------------------------------------
insert into public.notification_outbox (id, dedupe_key, channel, recipient, scheduled_at)
values
  ('a5000000-0000-4000-8000-000000000001', 't1:due:1', 'whatsapp', '+919100000001',
   now() - interval '2 minutes'),
  ('a5000000-0000-4000-8000-000000000002', 't1:due:2', 'sms', '+919100000002',
   now() - interval '1 minute'),
  ('a5000000-0000-4000-8000-000000000003', 't1:future:1', 'whatsapp', '+919100000003',
   now() + interval '1 hour');

-- (a) The claim takes only due pending rows, oldest first, and leases them.
create temporary table t1_claimed as
select * from public.claim_notification_outbox('t1-worker', 10, now());

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from t1_claimed;
  if v_count <> 2 then
    raise exception 'FAIL: expected 2 claimed rows, got %', v_count;
  end if;

  if exists (
    select 1 from t1_claimed
    where status <> 'processing' or locked_by <> 't1-worker'
       or locked_at is null or attempts <> 1
       or send_started_at is not null or provider_message_id is not null
  ) then
    raise exception 'FAIL: a claimed row was not leased correctly';
  end if;

  raise notice 'PASS: due rows are claimed, leased and attempt-counted';
end;
$$;

-- (b) A second claim in the same transaction returns nothing.
do $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.claim_notification_outbox('t1-worker-2', 10, now());

  if v_count <> 0 then
    raise exception 'FAIL: a claimed row was claimed again';
  end if;

  raise notice 'PASS: claimed rows are not claimed twice';
end;
$$;

-- (c) The future row is untouched.
do $$
declare
  v_status public.outbox_status;
  v_attempts integer;
begin
  select status, attempts into v_status, v_attempts
  from public.notification_outbox
  where id = 'a5000000-0000-4000-8000-000000000003';

  if v_status <> 'pending' or v_attempts <> 0 then
    raise exception 'FAIL: a not-yet-due row was claimed (% / %)', v_status, v_attempts;
  end if;

  raise notice 'PASS: not-yet-due rows stay pending';
end;
$$;

-- (d) The limit is honoured.
insert into public.notification_outbox (dedupe_key, channel, recipient, scheduled_at)
select 't1:bulk:' || n, 'whatsapp', '+919100000010', now() - interval '3 minutes'
from generate_series(1, 5) as n;

do $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.claim_notification_outbox('t1-worker', 3, now());

  if v_count <> 3 then
    raise exception 'FAIL: expected the claim limit 3, got %', v_count;
  end if;

  raise notice 'PASS: the batch limit is honoured';
end;
$$;

-- (e) A pending row with a send marker is never claimed (defensive guard).
--     Drain the rows left by (d) first.
select count(*) as drained
from public.claim_notification_outbox('t1-drain', 100, now());

insert into public.notification_outbox
  (dedupe_key, channel, recipient, scheduled_at, send_started_at)
values
  ('t1:marked', 'whatsapp', '+919100000011', now() - interval '1 minute', now());

do $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.claim_notification_outbox('t1-worker', 10, now());

  if v_count <> 0 then
    raise exception 'FAIL: a row with send_started_at was claimed';
  end if;

  raise notice 'PASS: rows with a send marker are never claimed';
end;
$$;

-- (f) New rows default to a utility message with no provider id.
do $$
declare
  v_kind text;
begin
  select message_kind into v_kind
  from public.notification_outbox
  where id = 'a5000000-0000-4000-8000-000000000001';

  if v_kind <> 'utility' then
    raise exception 'FAIL: expected the utility default, got %', v_kind;
  end if;

  raise notice 'PASS: message_kind defaults to utility';
end;
$$;

-- (g) Unknown message kinds are rejected.
do $$
begin
  begin
    insert into public.notification_outbox (dedupe_key, channel, recipient, message_kind)
    values ('t1:bad-kind', 'whatsapp', '+919100000012', 'promo');
    raise exception 'FAIL: an unknown message_kind was accepted';
  exception when check_violation then
    raise notice 'PASS: unknown message kinds are rejected';
  end;
end;
$$;

-- (h) Only service_role may call the claim.
do $$
begin
  if has_function_privilege(
    'anon', 'public.claim_notification_outbox(text,integer,timestamp with time zone)', 'execute'
  ) then
    raise exception 'FAIL: anon can claim outbox rows';
  end if;

  if has_function_privilege(
    'authenticated', 'public.claim_notification_outbox(text,integer,timestamp with time zone)',
    'execute'
  ) then
    raise exception 'FAIL: authenticated can claim outbox rows';
  end if;

  if not has_function_privilege(
    'service_role', 'public.claim_notification_outbox(text,integer,timestamp with time zone)',
    'execute'
  ) then
    raise exception 'FAIL: service_role cannot claim outbox rows';
  end if;

  raise notice 'PASS: the claim is service_role only';
end;
$$;

rollback;
