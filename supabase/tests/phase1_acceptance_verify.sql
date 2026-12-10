-- Independent Phase 1 verification, written by the tester (not a copy of
-- supabase/tests/rls_and_constraints.sql). Runs in one transaction, rolls back.
-- Covers: overlap exclusion (direct SQL), non-overlap/different staff,
-- status transitions, and RLS (anon denied; customer sees only own rows).

\set ON_ERROR_STOP on

begin;

-- Fixtures -------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'tester-a@example.test', '', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('b0000000-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'tester-b@example.test', '', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.customers (id, auth_user_id, full_name, mobile) values
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a', 'Tester A', '+919100000001'),
  ('c0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', 'Tester B', '+919100000002');

insert into public.staff (id, role_id, display_name) values
  ('d0000000-0000-4000-8000-000000000001', (select id from public.roles where code = 'barber'), 'Tester Barber One'),
  ('d0000000-0000-4000-8000-000000000002', (select id from public.roles where code = 'barber'), 'Tester Barber Two');

-- Public catalogue fixtures: one published and one draft service, one active
-- and one inactive working-hours row, one holiday.
insert into public.services (slug, name, price_paise, duration_minutes, is_published) values
  ('tester-haircut', 'Tester haircut', 15000, 20, true),
  ('tester-draft', 'Tester draft', 9000, 10, false);

insert into public.working_hours (staff_id, weekday, opens_at, closes_at, is_active) values
  (null, 1, '10:00', '19:00', true),
  (null, 2, '10:00', '19:00', false);

insert into public.holidays (holiday_date, name) values ('2030-03-01', 'Tester holiday');

-- 1. Overlap for the same staff is rejected by the database itself -----------
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('e0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000a',
        'd0000000-0000-4000-8000-000000000001', 'held',
        '2030-01-01 10:00+00', '2030-01-01 10:30+00', 30);
\echo 'PASS: baseline appointment inserted directly'

do $$
begin
  begin
    insert into public.appointments (customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
    values ('c0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-000000000001', 'held',
            '2030-01-01 10:15+00', '2030-01-01 10:45+00', 30);
    raise exception 'FAIL: overlapping held appointment was accepted';
  exception when exclusion_violation then
    raise notice 'PASS: overlap same staff rejected (sqlstate 23P01)';
  end;
end;
$$;

-- 2. The constraint also covers a confirmed appointment ----------------------
update public.appointments set status = 'confirmed'
where id = 'e0000000-0000-4000-8000-000000000001';

do $$
begin
  if (select status from public.appointments where id = 'e0000000-0000-4000-8000-000000000001') <> 'confirmed' then
    raise exception 'FAIL: held -> confirmed was not applied';
  end if;
  raise notice 'PASS: held -> confirmed accepted';

  begin
    insert into public.appointments (customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
    values ('c0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-000000000001', 'held',
            '2030-01-01 09:50+00', '2030-01-01 10:10+00', 20);
    raise exception 'FAIL: overlap with a confirmed appointment was accepted';
  exception when exclusion_violation then
    raise notice 'PASS: overlap with confirmed appointment rejected';
  end;
end;
$$;

-- 3. Non-overlapping same staff accepted; different staff may overlap --------
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('e0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-00000000000a',
        'd0000000-0000-4000-8000-000000000001', 'held',
        '2030-01-01 10:30+00', '2030-01-01 11:00+00', 30);
\echo 'PASS: back-to-back appointment for the same staff accepted'

insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('e0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-00000000000b',
        'd0000000-0000-4000-8000-000000000002', 'held',
        '2030-01-01 10:15+00', '2030-01-01 10:45+00', 30);
\echo 'PASS: same time slot for a different staff member accepted'

-- 4. Status transitions ------------------------------------------------------
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('e0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000a',
        'd0000000-0000-4000-8000-000000000002', 'held',
        '2030-01-02 10:00+00', '2030-01-02 10:30+00', 30);

do $$
begin
  begin
    insert into public.appointments (customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
    values ('c0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-000000000002', 'confirmed',
            '2030-01-03 10:00+00', '2030-01-03 10:30+00', 30);
    raise exception 'FAIL: appointment inserted directly as confirmed';
  exception when others then
    if sqlerrm like 'an appointment must start as held%' then
      raise notice 'PASS: insert as confirmed rejected';
    else
      raise;
    end if;
  end;
end;
$$;

do $$
begin
  begin
    update public.appointments set status = 'in_service'
    where id = 'e0000000-0000-4000-8000-000000000004';
    raise exception 'FAIL: held -> in_service accepted';
  exception when others then
    if sqlerrm like 'invalid appointment status transition%' then
      raise notice 'PASS: held -> in_service rejected';
    else
      raise;
    end if;
  end;

  begin
    update public.appointments set status = 'completed'
    where id = 'e0000000-0000-4000-8000-000000000004';
    raise exception 'FAIL: held -> completed accepted';
  exception when others then
    if sqlerrm like 'invalid appointment status transition%' then
      raise notice 'PASS: held -> completed rejected';
    else
      raise;
    end if;
  end;
end;
$$;

update public.appointments set status = 'confirmed'
where id = 'e0000000-0000-4000-8000-000000000004';
update public.appointments set status = 'checked_in'
where id = 'e0000000-0000-4000-8000-000000000004';
update public.appointments set status = 'in_service'
where id = 'e0000000-0000-4000-8000-000000000004';
update public.appointments set status = 'completed'
where id = 'e0000000-0000-4000-8000-000000000004';

do $$
begin
  if (select status from public.appointments where id = 'e0000000-0000-4000-8000-000000000004') <> 'completed' then
    raise exception 'FAIL: valid chain did not reach completed';
  end if;
  raise notice 'PASS: held -> confirmed -> checked_in -> in_service -> completed accepted';

  begin
    update public.appointments set status = 'cancelled'
    where id = 'e0000000-0000-4000-8000-000000000004';
    raise exception 'FAIL: completed -> cancelled accepted';
  exception when others then
    if sqlerrm like 'invalid appointment status transition%' then
      raise notice 'PASS: completed -> cancelled rejected';
    else
      raise;
    end if;
  end;
end;
$$;

-- 5. RLS: anon is denied private tables; customer sees only own rows ----------
-- Clean slate for exact counts.
delete from public.appointments;

insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes) values
  ('e0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a',
   'd0000000-0000-4000-8000-000000000001', 'held', '2030-02-01 10:00+00', '2030-02-01 10:30+00', 30),
  ('e0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b',
   'd0000000-0000-4000-8000-000000000002', 'held', '2030-02-01 10:00+00', '2030-02-01 10:30+00', 30);

insert into public.payments (id, appointment_id, customer_id, amount_paise, idempotency_key) values
  ('f0000000-0000-4000-8000-00000000000a', 'e0000000-0000-4000-8000-00000000000a',
   'c0000000-0000-4000-8000-00000000000a', 20000, 'tester-payment-a'),
  ('f0000000-0000-4000-8000-00000000000b', 'e0000000-0000-4000-8000-00000000000b',
   'c0000000-0000-4000-8000-00000000000b', 12000, 'tester-payment-b');

set local role anon;

do $$
begin
  begin
    perform 1 from public.customers limit 1;
    raise exception 'FAIL: anon could read customers';
  exception when insufficient_privilege then
    raise notice 'PASS: anon denied on customers';
  end;

  begin
    perform 1 from public.payments limit 1;
    raise exception 'FAIL: anon could read payments';
  exception when insufficient_privilege then
    raise notice 'PASS: anon denied on payments';
  end;
end;
$$;

reset role;

-- Customer A sees only A's rows.
select set_config('request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  n integer;
  hit boolean;
begin
  select count(*) into n from public.customers;
  if n <> 1 or not exists (select 1 from public.customers where id = 'c0000000-0000-4000-8000-00000000000a') then
    raise exception 'FAIL: customer A saw % customer rows', n;
  end if;

  select count(*) into n from public.appointments;
  if n <> 1 or not exists (select 1 from public.appointments where id = 'e0000000-0000-4000-8000-00000000000a') then
    raise exception 'FAIL: customer A saw % appointment rows', n;
  end if;

  select count(*) into n from public.payments;
  if n <> 0 then
    raise exception 'FAIL: customer A saw % payment rows', n;
  end if;

  -- A signed-in customer keeps the public storefront...
  select count(*) into n from public.services;
  if n <> 1 then
    raise exception 'FAIL: customer A saw % services, expected only the published one', n;
  end if;

  select count(*) into n from public.working_hours;
  if n <> 1 then
    raise exception 'FAIL: customer A saw % working-hour rows', n;
  end if;

  select count(*) into n from public.holidays;
  if n <> 1 then
    raise exception 'FAIL: customer A saw % holiday rows', n;
  end if;

  select count(*) into n from public.staff_public;
  if n <> 2 then
    raise exception 'FAIL: customer A saw % public staff rows', n;
  end if;

  -- ...but never the staff base table (mobile, email, auth ids).
  select count(*) into n from public.staff;
  if n <> 0 then
    raise exception 'FAIL: customer A saw % staff base rows', n;
  end if;

  select exists (select 1 from public.customers where id = 'c0000000-0000-4000-8000-00000000000b') into hit;
  if hit then
    raise exception 'FAIL: customer A could read customer B';
  end if;

  update public.appointments set notes = 'tampered'
  where id = 'e0000000-0000-4000-8000-00000000000b';
  if found then
    raise exception 'FAIL: customer A updated customer B appointment';
  end if;

  raise notice 'PASS: customer A sees only own rows (1 customer, 1 appointment, 0 payments)';
end;
$$;

reset role;

-- Customer B sees only B's rows.
select set_config('request.jwt.claims',
  '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  n integer;
begin
  select count(*) into n from public.appointments;
  if n <> 1 or not exists (select 1 from public.appointments where id = 'e0000000-0000-4000-8000-00000000000b') then
    raise exception 'FAIL: customer B saw % appointment rows', n;
  end if;
  raise notice 'PASS: customer B sees only own appointment';
end;
$$;

reset role;

\echo 'ALL INDEPENDENT CHECKS PASSED'
rollback;
