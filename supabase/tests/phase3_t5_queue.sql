-- Phase 3 T5 database invariants: queue idempotency and waitlist claim.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase3_t5_queue.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- Fixtures -------------------------------------------------------------------
insert into public.customers (id, full_name, mobile) values
  ('c2000000-0000-4000-8000-000000000001', 'T5 Tester', '+919100000020');

insert into public.staff (id, role_id, display_name) values
  ('d2000000-0000-4000-8000-000000000001',
   (select id from public.roles where code = 'barber'), 'T5 Barber');

insert into public.services
  (id, slug, name, price_paise, duration_minutes, is_published)
values
  ('e2000000-0000-4000-8000-000000000001', 't5-haircut', 'T5 Haircut', 20000, 30, true);

insert into public.staff_services (staff_id, service_id) values
  ('d2000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001');

-- (a) One active place in line per mobile. The partial unique index is the
--     concurrency guard behind POST /api/v1/queue.
insert into public.walkin_queue
  (id, guest_name, guest_mobile, service_id, status, access_token_hash)
values
  ('a2000000-0000-4000-8000-000000000001', 'T5 Walker', '+919100000020',
   'e2000000-0000-4000-8000-000000000001', 'waiting', repeat('a', 64));

do $$
begin
  begin
    insert into public.walkin_queue
      (guest_name, guest_mobile, service_id, status, access_token_hash)
    values
      ('T5 Walker Again', '+919100000020', 'e2000000-0000-4000-8000-000000000001',
       'waiting', repeat('b', 64));
    raise exception 'FAIL: a second active queue entry for one mobile was accepted';
  exception when unique_violation then
    raise notice 'PASS: one active queue entry per mobile is enforced';
  end;
end;
$$;

update public.walkin_queue
set status = 'cancelled'
where id = 'a2000000-0000-4000-8000-000000000001';

insert into public.walkin_queue
  (id, guest_name, guest_mobile, service_id, status, access_token_hash)
values
  ('a2000000-0000-4000-8000-000000000002', 'T5 Walker', '+919100000020',
   'e2000000-0000-4000-8000-000000000001', 'waiting', repeat('c', 64));

\echo 'PASS: a cancelled entry frees the mobile to join again'

-- (b) One active place per customer id, the other idempotency index.
insert into public.walkin_queue
  (id, customer_id, guest_mobile, service_id, status, access_token_hash)
values
  ('a2000000-0000-4000-8000-000000000003', 'c2000000-0000-4000-8000-000000000001',
   '+919100000021', 'e2000000-0000-4000-8000-000000000001', 'called', repeat('d', 64));

do $$
begin
  begin
    insert into public.walkin_queue
      (customer_id, guest_mobile, service_id, status, access_token_hash)
    values
      ('c2000000-0000-4000-8000-000000000001', '+919100000099',
       'e2000000-0000-4000-8000-000000000001', 'waiting', repeat('e', 64));
    raise exception 'FAIL: a second active queue entry for one customer was accepted';
  exception when unique_violation then
    raise notice 'PASS: one active queue entry per customer is enforced';
  end;
end;
$$;

-- (c) Access and claim token digests are unique, so a collision cannot make
--     two people share one queue/waitlist link.
do $$
begin
  begin
    insert into public.walkin_queue
      (guest_mobile, service_id, status, access_token_hash)
    values
      ('+919100000098', 'e2000000-0000-4000-8000-000000000001', 'waiting', repeat('a', 64));
    raise exception 'FAIL: a duplicate queue access token hash was accepted';
  exception when unique_violation then
    raise notice 'PASS: queue access token hashes are unique';
  end;
end;
$$;

-- (d) offered -> claimed with an unexpired offer matches exactly once. This is
--     the statement behind POST /api/v1/waitlist/[id]/claim.
insert into public.waitlist
  (id, customer_id, service_id, status, desired_from, desired_to,
   offer_expires_at, claim_token_hash)
values
  ('b2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001',
   'e2000000-0000-4000-8000-000000000001', 'offered',
   now() + interval '1 day', now() + interval '2 days',
   now() + interval '15 minutes', repeat('f', 64));

do $$
declare
  changed integer;
begin
  update public.waitlist
  set status = 'claimed', offer_expires_at = null
  where id = 'b2000000-0000-4000-8000-000000000001'
    and status = 'offered'
    and offer_expires_at > now();
  get diagnostics changed = row_count;

  if changed <> 1 then
    raise exception 'FAIL: the first claim changed % rows, expected 1', changed;
  end if;

  update public.waitlist
  set status = 'claimed', offer_expires_at = null
  where id = 'b2000000-0000-4000-8000-000000000001'
    and status = 'offered'
    and offer_expires_at > now();
  get diagnostics changed = row_count;

  if changed <> 0 then
    raise exception 'FAIL: the second claim changed % rows, expected 0', changed;
  end if;

  raise notice 'PASS: exactly one claim wins the offered -> claimed update';
end;
$$;

-- (e) An expired offer cannot be claimed.
insert into public.waitlist
  (id, customer_id, service_id, status, desired_from, desired_to,
   offer_expires_at, claim_token_hash)
values
  ('b2000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000001',
   'e2000000-0000-4000-8000-000000000001', 'offered',
   now() + interval '1 day', now() + interval '2 days',
   now() - interval '1 minute', repeat('9', 64));

do $$
declare
  changed integer;
begin
  update public.waitlist
  set status = 'claimed', offer_expires_at = null
  where id = 'b2000000-0000-4000-8000-000000000002'
    and status = 'offered'
    and offer_expires_at > now();
  get diagnostics changed = row_count;

  if changed <> 0 then
    raise exception 'FAIL: an expired offer was claimed';
  end if;

  raise notice 'PASS: an expired offer cannot be claimed';
end;
$$;

-- (f) The 15-minute claim window setting exists.
do $$
begin
  if (select value from public.settings where key = 'waitlist_claim_minutes')
       is distinct from '15'::jsonb then
    raise exception 'FAIL: waitlist_claim_minutes is missing or not 15';
  end if;

  raise notice 'PASS: the waitlist claim window is 15 minutes';
end;
$$;

-- (g) One active waitlist entry per customer and service. The partial unique
--     index is the concurrency guard behind POST /api/v1/waitlist.
insert into public.customers (id, full_name, mobile) values
  ('c2000000-0000-4000-8000-000000000002', 'T5 Waiter', '+919100000022');

insert into public.waitlist
  (id, customer_id, service_id, status, desired_from, desired_to, claim_token_hash)
values
  ('b2000000-0000-4000-8000-000000000003', 'c2000000-0000-4000-8000-000000000002',
   'e2000000-0000-4000-8000-000000000001', 'waiting',
   now() + interval '1 day', now() + interval '2 days', repeat('8', 64));

do $$
begin
  begin
    insert into public.waitlist
      (customer_id, service_id, status, desired_from, desired_to, claim_token_hash)
    values
      ('c2000000-0000-4000-8000-000000000002', 'e2000000-0000-4000-8000-000000000001',
       'waiting', now() + interval '3 days', now() + interval '4 days', repeat('7', 64));
    raise exception 'FAIL: a duplicate active waitlist entry was accepted';
  exception when unique_violation then
    raise notice 'PASS: one active waitlist entry per customer and service is enforced';
  end;
end;
$$;

update public.waitlist
set status = 'claimed', offer_expires_at = null
where id = 'b2000000-0000-4000-8000-000000000003';

insert into public.waitlist
  (customer_id, service_id, status, desired_from, desired_to, claim_token_hash)
values
  ('c2000000-0000-4000-8000-000000000002', 'e2000000-0000-4000-8000-000000000001',
   'waiting', now() + interval '3 days', now() + interval '4 days', repeat('6', 64));

\echo 'PASS: a claimed entry frees the customer to join again'

-- (h) Both tables still have row-level security enabled.
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.waitlist'::regclass) then
    raise exception 'FAIL: waitlist lost row-level security';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.walkin_queue'::regclass) then
    raise exception 'FAIL: walkin_queue lost row-level security';
  end if;

  raise notice 'PASS: waitlist and walkin_queue keep row-level security';
end;
$$;

\echo 'ALL PHASE 3 T5 CHECKS PASSED'
rollback;
