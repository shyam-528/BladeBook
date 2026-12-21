-- Phase 5 T7: the outbox attempt budget is 4 in total (one send + three
-- retries, docs/SPEC.md §8), while an explicit per-row value is honoured.
-- Run against a freshly reset local database (the migration must have run):
--   Get-Content -Raw supabase/tests/phase5_t7_outbox_max_attempts.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- (a) A row inserted without max_attempts takes the new default of 4.
insert into public.notification_outbox (dedupe_key, channel, recipient)
values ('t7:max-attempts:default', 'whatsapp', '+919100000021');

do $$
declare
  v_max_attempts integer;
begin
  select max_attempts into v_max_attempts
  from public.notification_outbox
  where dedupe_key = 't7:max-attempts:default';

  if v_max_attempts <> 4 then
    raise exception 'FAIL: expected the default max_attempts 4, got %', v_max_attempts;
  end if;

  raise notice 'PASS: max_attempts defaults to 4 (one send plus three retries)';
end;
$$;

-- (b) An explicit per-row value is preserved, never rewritten by the default.
insert into public.notification_outbox (dedupe_key, channel, recipient, max_attempts)
values ('t7:max-attempts:explicit', 'whatsapp', '+919100000022', 2);

do $$
declare
  v_max_attempts integer;
begin
  select max_attempts into v_max_attempts
  from public.notification_outbox
  where dedupe_key = 't7:max-attempts:explicit';

  if v_max_attempts <> 2 then
    raise exception 'FAIL: expected the explicit max_attempts 2, got %', v_max_attempts;
  end if;

  raise notice 'PASS: an explicit max_attempts is honoured as written';
end;
$$;

rollback;
