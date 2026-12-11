-- Phase 3 T4 database invariants: A5 hold expiry and the reschedule/cancel
-- transitions. Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase3_t4_invariants.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- Fixtures -------------------------------------------------------------------
insert into public.customers (id, full_name, mobile) values
  ('c1000000-0000-4000-8000-000000000001', 'T4 Tester', '+919100000010');

insert into public.staff (id, role_id, display_name) values
  ('d1000000-0000-4000-8000-000000000001',
   (select id from public.roles where code = 'barber'), 'T4 Barber');

-- (a) A5: an expired hold is released, a fresh hold stays, a second run is a no-op
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes, hold_expires_at)
values
  ('f1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001',
   'd1000000-0000-4000-8000-000000000001', '2031-01-01 10:00+00', '2031-01-01 10:30+00', 30,
   now() - interval '1 minute'),
  ('f1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001',
   'd1000000-0000-4000-8000-000000000001', '2031-01-01 11:00+00', '2031-01-01 11:30+00', 30,
   now() + interval '5 minutes');

do $$
declare
  released integer;
begin
  -- The exact statement releaseExpiredHolds runs.
  update public.appointments set status = 'expired'
  where status = 'held' and hold_expires_at <= now();
  get diagnostics released = row_count;

  if released <> 1 then
    raise exception 'FAIL: A5 released % holds, expected 1', released;
  end if;

  if (select status from public.appointments
      where id = 'f1000000-0000-4000-8000-000000000001') <> 'expired' then
    raise exception 'FAIL: the expired hold was not released';
  end if;

  if (select status from public.appointments
      where id = 'f1000000-0000-4000-8000-000000000002') <> 'held' then
    raise exception 'FAIL: A5 released a fresh hold';
  end if;

  raise notice 'PASS: A5 released the expired hold and kept the fresh one';

  -- A concurrent run sees only already-released rows: no double transition.
  update public.appointments set status = 'expired'
  where status = 'held' and hold_expires_at <= now();
  get diagnostics released = row_count;

  if released <> 0 then
    raise exception 'FAIL: the second A5 run released % rows', released;
  end if;

  raise notice 'PASS: a concurrent A5 run is a no-op, not a transition error';
end;
$$;

-- (b) Reschedule: the exclusion constraint still guards the move, and a
--     booking may shift onto a range that overlaps its own old one.
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes)
values
  ('f1000000-0000-4000-8000-000000000011', 'c1000000-0000-4000-8000-000000000001',
   'd1000000-0000-4000-8000-000000000001', '2031-02-01 10:00+00', '2031-02-01 10:30+00', 30),
  ('f1000000-0000-4000-8000-000000000012', 'c1000000-0000-4000-8000-000000000001',
   'd1000000-0000-4000-8000-000000000001', '2031-02-01 11:00+00', '2031-02-01 11:30+00', 30);

update public.appointments set status = 'confirmed'
where id in ('f1000000-0000-4000-8000-000000000011', 'f1000000-0000-4000-8000-000000000012');

do $$
begin
  begin
    update public.appointments
    set starts_at = '2031-02-01 11:15+00', blocked_until = '2031-02-01 11:45+00'
    where id = 'f1000000-0000-4000-8000-000000000011';
    raise exception 'FAIL: reschedule onto another appointment was accepted';
  exception when exclusion_violation then
    raise notice 'PASS: reschedule onto another booking rejected by no_double_booking';
  end;

  update public.appointments
  set starts_at = '2031-02-01 10:15+00', blocked_until = '2031-02-01 10:45+00'
  where id = 'f1000000-0000-4000-8000-000000000011';

  raise notice 'PASS: a reschedule overlapping its own previous time is accepted';
end;
$$;

-- (c) Cancel frees the chair, and cancelling again is a harmless no-op.
update public.appointments
set status = 'cancelled', cancelled_at = now()
where id = 'f1000000-0000-4000-8000-000000000012';

insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes)
values
  ('f1000000-0000-4000-8000-000000000013', 'c1000000-0000-4000-8000-000000000001',
   'd1000000-0000-4000-8000-000000000001', '2031-02-01 11:00+00', '2031-02-01 11:30+00', 30);

\echo 'PASS: a cancelled appointment no longer blocks the slot'

update public.appointments
set status = 'cancelled'
where id = 'f1000000-0000-4000-8000-000000000012';

\echo 'PASS: cancelling an already cancelled appointment is a no-op'

-- (d) No-show: confirmed -> no_show is allowed and frees the chair.
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes)
values
  ('f1000000-0000-4000-8000-000000000014', 'c1000000-0000-4000-8000-000000000001',
   'd1000000-0000-4000-8000-000000000001', '2031-02-02 10:00+00', '2031-02-02 10:30+00', 30);

update public.appointments set status = 'confirmed'
where id = 'f1000000-0000-4000-8000-000000000014';
update public.appointments set status = 'no_show'
where id = 'f1000000-0000-4000-8000-000000000014';

insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes)
values
  ('f1000000-0000-4000-8000-000000000015', 'c1000000-0000-4000-8000-000000000001',
   'd1000000-0000-4000-8000-000000000001', '2031-02-02 10:00+00', '2031-02-02 10:30+00', 30);

\echo 'PASS: confirmed -> no_show is allowed and no longer blocks the slot'

\echo 'ALL PHASE 3 T4 CHECKS PASSED'
rollback;
