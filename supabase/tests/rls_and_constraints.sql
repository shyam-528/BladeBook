-- Database verification for the Phase 1 schema.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/rls_and_constraints.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- Fixtures -------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'customer-one@example.test', '', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now()
);

insert into public.customers (id, auth_user_id, full_name, mobile) values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Customer One', '+919000000001'),
  ('22222222-2222-4222-8222-222222222222', null, 'Customer Two', '+919000000002');

insert into public.staff (id, role_id, display_name)
values ('33333333-3333-4333-8333-333333333333', (select id from public.roles where code = 'barber'), 'Barber One');

insert into public.services (id, slug, name, price_paise, duration_minutes, is_published)
values ('44444444-4444-4444-8444-444444444444', 'haircut', 'Haircut', 30000, 25, true);

insert into public.services (id, slug, name, price_paise, duration_minutes, is_published)
values ('45454545-4545-4545-8545-454545454545', 'draft-service', 'Draft service', 10000, 15, false);

insert into public.working_hours (staff_id, weekday, opens_at, closes_at, is_active) values
  (null, 1, '09:00', '18:00', true),
  (null, 2, '09:00', '18:00', false);

insert into public.holidays (holiday_date, name) values ('2027-01-15', 'Verification holiday');

-- (a) overlapping appointments for the same barber are rejected --------------
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2027-01-10 10:00+05:30', '2027-01-10 10:30+05:30', 25);

do $$
begin
  begin
    insert into public.appointments (customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
    values ('22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', 'held',
            '2027-01-10 10:15+05:30', '2027-01-10 10:45+05:30', 25);
    raise exception 'FAIL: overlapping appointment was accepted';
  exception when exclusion_violation then
    raise notice 'PASS: overlapping appointment rejected by no_double_booking';
  end;
end;
$$;

-- (b) non-overlapping appointments are accepted ------------------------------
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('66666666-6666-4666-8666-666666666666', '22222222-2222-4222-8222-222222222222',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2027-01-10 10:30+05:30', '2027-01-10 11:00+05:30', 25);

do $$
declare
  n integer;
begin
  select count(*) into n from public.appointments;
  if n <> 2 then
    raise exception 'FAIL: expected 2 appointments, found %', n;
  end if;
  raise notice 'PASS: non-overlapping appointment accepted';
end;
$$;

-- (c) invalid status transitions are rejected --------------------------------
do $$
begin
  begin
    update public.appointments set status = 'in_service'
    where id = '55555555-5555-4555-8555-555555555555';
    raise exception 'FAIL: held -> in_service was accepted';
  exception when others then
    if sqlerrm like 'invalid appointment status transition%' then
      raise notice 'PASS: invalid transition rejected (%)', sqlerrm;
    else
      raise;
    end if;
  end;
end;
$$;

update public.appointments set status = 'confirmed'
where id = '55555555-5555-4555-8555-555555555555';
\echo 'PASS: held -> confirmed accepted'

-- (d) RLS -------------------------------------------------------------------
set local role anon;

do $$
declare
  n integer;
begin
  select count(*) into n from public.services;
  if n <> 1 then
    raise exception 'FAIL: anon saw % services, expected only the published one', n;
  end if;

  select count(*) into n from public.working_hours;
  if n <> 1 then
    raise exception 'FAIL: anon saw % working hours, expected only the active one', n;
  end if;

  select count(*) into n from public.holidays;
  if n <> 1 then
    raise exception 'FAIL: anon saw % holiday rows', n;
  end if;

  select count(*) into n from public.staff_public;
  if n <> 1 then
    raise exception 'FAIL: anon saw % public staff rows', n;
  end if;

  begin
    perform 1 from public.staff limit 1;
    raise exception 'FAIL: anon could read the staff base table';
  exception when insufficient_privilege then
    raise notice 'PASS: anon reads public staff info only through staff_public';
  end;

  begin
    perform 1 from public.payments limit 1;
    raise exception 'FAIL: anon could read payments';
  exception when insufficient_privilege then
    raise notice 'PASS: anon denied on private table payments';
  end;

  begin
    perform 1 from public.customers limit 1;
    raise exception 'FAIL: anon could read customers';
  exception when insufficient_privilege then
    raise notice 'PASS: anon denied on private table customers';
  end;

  raise notice 'PASS: anon sees only published catalogue rows';
end;
$$;

reset role;

-- A signed-in customer sees only their own rows.
select set_config(
  'request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  select count(*) into n from public.appointments;
  if n <> 1 then
    raise exception 'FAIL: customer saw % appointments, expected 1', n;
  end if;

  select count(*) into n from public.customers;
  if n <> 1 then
    raise exception 'FAIL: customer saw % customer rows, expected 1', n;
  end if;

  select count(*) into n from public.payments;
  if n <> 0 then
    raise exception 'FAIL: customer saw % payment rows, expected 0', n;
  end if;

  -- Signed-in customers keep the public storefront.
  select count(*) into n from public.services;
  if n <> 1 then
    raise exception 'FAIL: customer saw % services, expected only the published one', n;
  end if;

  select count(*) into n from public.working_hours;
  if n <> 1 then
    raise exception 'FAIL: customer saw % working hours, expected only the active one', n;
  end if;

  select count(*) into n from public.holidays;
  if n <> 1 then
    raise exception 'FAIL: customer saw % holiday rows', n;
  end if;

  select count(*) into n from public.staff_public;
  if n <> 1 then
    raise exception 'FAIL: customer saw % public staff rows', n;
  end if;

  -- ...but never the staff base table's contact columns.
  select count(*) into n from public.staff;
  if n <> 0 then
    raise exception 'FAIL: customer saw % staff base rows', n;
  end if;

  begin
    perform mobile from public.staff_public limit 1;
    raise exception 'FAIL: staff_public exposed a mobile column';
  exception when undefined_column then
    raise notice 'PASS: staff_public has no contact columns';
  end;

  raise notice 'PASS: customer RLS isolates own rows and keeps public catalogue';
end;
$$;

reset role;

-- (e) a customer can only cancel, and cancelling frees the slot --------------
select set_config(
  'request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
begin
  begin
    update public.appointments set status = 'checked_in'
    where id = '55555555-5555-4555-8555-555555555555';
    raise exception 'FAIL: customer could force a check-in';
  exception when others then
    if sqlerrm like 'customers may only cancel%' then
      raise notice 'PASS: customer cannot change appointment progress';
    else
      raise;
    end if;
  end;

  begin
    update public.appointments set notes = 'tampered'
    where id = '55555555-5555-4555-8555-555555555555';
    raise exception 'FAIL: customer changed notes';
  exception when others then
    if sqlerrm like 'customers may only cancel%' then
      raise notice 'PASS: customer cannot change notes';
    else
      raise;
    end if;
  end;

  begin
    update public.appointments set manage_token_hash = repeat('1', 64)
    where id = '55555555-5555-4555-8555-555555555555';
    raise exception 'FAIL: customer changed manage_token_hash';
  exception when others then
    if sqlerrm like 'customers may only cancel%' then
      raise notice 'PASS: customer cannot change manage_token_hash';
    else
      raise;
    end if;
  end;

  begin
    update public.appointments set cancelled_at = now()
    where id = '55555555-5555-4555-8555-555555555555';
    raise exception 'FAIL: customer set cancelled_at';
  exception when others then
    if sqlerrm like 'customers may only cancel%' then
      raise notice 'PASS: customer cannot set cancelled_at';
    else
      raise;
    end if;
  end;

  begin
    update public.appointments set cancel_reason = 'not cancelling'
    where id = '55555555-5555-4555-8555-555555555555';
    raise exception 'FAIL: customer set cancel_reason without cancelling';
  exception when others then
    if sqlerrm like 'cancel_reason may only be set when cancelling%' then
      raise notice 'PASS: customer cannot set cancel_reason without cancelling';
    else
      raise;
    end if;
  end;
end;
$$;

update public.appointments set status = 'cancelled'
where id = '55555555-5555-4555-8555-555555555555';

do $$
declare
  ts timestamptz;
begin
  select cancelled_at into ts from public.appointments
  where id = '55555555-5555-4555-8555-555555555555';
  if ts is null then
    raise exception 'FAIL: cancelled_at was not stamped';
  end if;
  raise notice 'PASS: customer cancelled own appointment';
end;
$$;

reset role;

insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('77777777-7777-4777-8777-777777777777', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2027-01-10 09:55+05:30', '2027-01-10 10:20+05:30', 20);
\echo 'PASS: cancelled appointment no longer blocks its old slot'

-- (f) append-only tables reject update and delete ---------------------------
insert into public.loyalty_ledger (customer_id, kind, points, reason)
values ('11111111-1111-4111-8111-111111111111', 'adjust', 5, 'verification row');

do $$
begin
  begin
    update public.loyalty_ledger set points = 6
    where customer_id = '11111111-1111-4111-8111-111111111111';
    raise exception 'FAIL: loyalty_ledger update was accepted';
  exception when others then
    if sqlstate = '23001' then
      raise notice 'PASS: loyalty_ledger is append-only';
    else
      raise;
    end if;
  end;
end;
$$;

insert into public.audit_log (action) values ('verification');

do $$
begin
  begin
    delete from public.audit_log where action = 'verification';
    raise exception 'FAIL: audit_log delete was accepted';
  exception when others then
    if sqlstate = '23001' then
      raise notice 'PASS: audit_log is append-only';
    else
      raise;
    end if;
  end;
end;
$$;

-- (g) staff role separation: owner sees everything, barber only their own ----
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'owner@example.test', '', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'barber@example.test', '', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('abababab-abab-4bab-8bab-abababababab', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'receptionist@example.test', '', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now());

update public.staff
set auth_user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
where id = '33333333-3333-4333-8333-333333333333';

insert into public.staff (id, auth_user_id, role_id, display_name) values
  ('88888888-8888-4888-8888-888888888888', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
   (select id from public.roles where code = 'owner'), 'Owner One'),
  ('99999999-9999-4999-8999-999999999999', null,
   (select id from public.roles where code = 'barber'), 'Barber Two'),
  ('acacacac-acac-4cac-8cac-acacacacacac', 'abababab-abab-4bab-8bab-abababababab',
   (select id from public.roles where code = 'receptionist'), 'Receptionist One');

insert into public.customers (id, full_name, mobile)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Customer Three', '+919000000003');

insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        '99999999-9999-4999-8999-999999999999', 'held',
        '2027-01-10 12:00+05:30', '2027-01-10 12:30+05:30', 25);

select set_config(
  'request.jwt.claims',
  '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  select count(*) into n from public.appointments;
  if n <> 4 then
    raise exception 'FAIL: owner saw % appointments, expected 4', n;
  end if;

  select count(*) into n from public.customers;
  if n <> 3 then
    raise exception 'FAIL: owner saw % customers, expected 3', n;
  end if;

  select count(*) into n from public.audit_log;
  if n < 1 then
    raise exception 'FAIL: owner could not read audit_log';
  end if;

  raise notice 'PASS: owner sees all rows';
end;
$$;

reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  select count(*) into n from public.appointments;
  if n <> 3 then
    raise exception 'FAIL: barber saw % appointments, expected 3', n;
  end if;

  select count(*) into n from public.customers;
  if n <> 2 then
    raise exception 'FAIL: barber saw % customers, expected 2', n;
  end if;

  select count(*) into n from public.audit_log;
  if n <> 0 then
    raise exception 'FAIL: barber saw % audit rows, expected 0', n;
  end if;

  raise notice 'PASS: barber sees own schedule only';
end;
$$;

-- (h) a barber may progress status but never change money/customer fields -----
do $$
begin
  begin
    update public.appointments set price_paise = 1
    where id = '77777777-7777-4777-8777-777777777777';
    raise exception 'FAIL: barber changed price_paise';
  exception when others then
    if sqlerrm like 'barbers may only update appointment status and progress%' then
      raise notice 'PASS: barber cannot change price_paise';
    else
      raise;
    end if;
  end;

  begin
    update public.appointments set customer_id = '22222222-2222-4222-8222-222222222222'
    where id = '77777777-7777-4777-8777-777777777777';
    raise exception 'FAIL: barber changed customer_id';
  exception when others then
    if sqlerrm like 'barbers may only update appointment status and progress%' then
      raise notice 'PASS: barber cannot change customer_id';
    else
      raise;
    end if;
  end;
end;
$$;

update public.appointments set status = 'confirmed'
where id = '77777777-7777-4777-8777-777777777777';
\echo 'PASS: barber progressed their own appointment held -> confirmed'

reset role;

-- (i) money records are read-only for staff (webhook/service role only) ------
-- docs/SPEC.md section 2 rule 6: only a signature-verified webhook confirms a
-- payment. Staff sessions keep SELECT; INSERT/UPDATE/DELETE are revoked.
insert into public.payments (id, appointment_id, customer_id, amount_paise, idempotency_key)
values ('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0', null,
        '11111111-1111-4111-8111-111111111111', 5000, 'verification-payment');

insert into public.refunds (id, payment_id, amount_paise, idempotency_key)
values ('f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1', 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0',
        5000, 'verification-refund');

select set_config(
  'request.jwt.claims',
  '{"sub":"abababab-abab-4bab-8bab-abababababab","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  begin
    delete from public.payments where id = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
    raise exception 'FAIL: receptionist deleted a payment';
  exception when insufficient_privilege then
    raise notice 'PASS: receptionist cannot delete payments';
  end;

  begin
    delete from public.refunds where id = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
    raise exception 'FAIL: receptionist deleted a refund';
  exception when insufficient_privilege then
    raise notice 'PASS: receptionist cannot delete refunds';
  end;

  begin
    update public.payments set status = 'captured'
    where id = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
    raise exception 'FAIL: receptionist updated a payment status';
  exception when insufficient_privilege then
    raise notice 'PASS: receptionist cannot update payments';
  end;

  begin
    update public.refunds set status = 'processed'
    where id = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
    raise exception 'FAIL: receptionist updated a refund status';
  exception when insufficient_privilege then
    raise notice 'PASS: receptionist cannot update refunds';
  end;

  begin
    insert into public.payments (customer_id, amount_paise, idempotency_key)
    values ('11111111-1111-4111-8111-111111111111', 100, 'receptionist-payment');
    raise exception 'FAIL: receptionist inserted a payment';
  exception when insufficient_privilege then
    raise notice 'PASS: receptionist cannot insert payments';
  end;

  begin
    insert into public.refunds (payment_id, amount_paise, idempotency_key)
    values ('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0', 100, 'receptionist-refund');
    raise exception 'FAIL: receptionist inserted a refund';
  exception when insufficient_privilege then
    raise notice 'PASS: receptionist cannot insert refunds';
  end;

  select count(*) into n from public.payments
  where id = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
  if n <> 1 then
    raise exception 'FAIL: receptionist cannot read payments anymore (%)', n;
  end if;
  select count(*) into n from public.refunds
  where id = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
  if n <> 1 then
    raise exception 'FAIL: receptionist cannot read refunds anymore (%)', n;
  end if;
  raise notice 'PASS: receptionist can still read payments and refunds';

  delete from public.appointments where id = '77777777-7777-4777-8777-777777777777';
  if found then
    raise exception 'FAIL: receptionist deleted an appointment';
  end if;
  raise notice 'PASS: receptionist cannot delete appointments';
end;
$$;

reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  begin
    delete from public.payments where id = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
    raise exception 'FAIL: owner deleted a payment';
  exception when insufficient_privilege then
    raise notice 'PASS: owner cannot delete payments either';
  end;

  begin
    update public.payments set status = 'captured'
    where id = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
    raise exception 'FAIL: owner updated a payment status';
  exception when insufficient_privilege then
    raise notice 'PASS: owner cannot update payments either';
  end;

  begin
    update public.refunds set status = 'processed'
    where id = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
    raise exception 'FAIL: owner updated a refund status';
  exception when insufficient_privilege then
    raise notice 'PASS: owner cannot update refunds either';
  end;

  begin
    insert into public.refunds (payment_id, amount_paise, idempotency_key)
    values ('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0', 100, 'owner-refund');
    raise exception 'FAIL: owner inserted a refund';
  exception when insufficient_privilege then
    raise notice 'PASS: owner cannot insert refunds either';
  end;

  select count(*) into n from public.payments
  where id = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
  if n <> 1 then
    raise exception 'FAIL: owner cannot read payments anymore (%)', n;
  end if;
  raise notice 'PASS: owner can still read payments';
end;
$$;

delete from public.appointments where id = '77777777-7777-4777-8777-777777777777';

reset role;

do $$
declare
  n integer;
begin
  select count(*) into n from public.appointments
  where id = '77777777-7777-4777-8777-777777777777';
  if n <> 0 then
    raise exception 'FAIL: owner could not delete an appointment';
  end if;
  raise notice 'PASS: owner keeps appointment delete';
end;
$$;

-- service_role keeps the writes the webhook and jobs need. The staff claims are
-- cleared first, so it is not the owner policy doing the work.
select set_config('request.jwt.claims', '{}', true);
set local role service_role;

do $$
declare
  n integer;
begin
  update public.payments set status = 'captured'
  where id = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';
  if not found then
    raise exception 'FAIL: service_role could not update a payment';
  end if;
  raise notice 'PASS: service_role can update payments';

  insert into public.payments (id, customer_id, amount_paise, idempotency_key)
  values ('f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2', '11111111-1111-4111-8111-111111111111',
          700, 'service-role-payment');

  insert into public.refunds (id, payment_id, amount_paise, idempotency_key)
  values ('f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3', 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0',
          700, 'service-role-refund');

  update public.refunds set status = 'processed'
  where id = 'f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3';
  if not found then
    raise exception 'FAIL: service_role could not update a refund';
  end if;
  raise notice 'PASS: service_role can insert payments/refunds and update refunds';

  select count(*) into n from public.payments;
  if n < 2 then
    raise exception 'FAIL: service_role read % payments, expected at least 2', n;
  end if;
  raise notice 'PASS: service_role can read payments';

  delete from public.payments where id = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';
  if not found then
    raise exception 'FAIL: service_role could not delete its own payment';
  end if;
  raise notice 'PASS: service_role can delete payments';
end;
$$;

reset role;

-- (j) cancelled, expired and completed appointments do not block a slot ------
-- A held appointment blocks the slot...
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2030-01-01 10:00+00', '2030-01-01 10:35+00', 30);

do $$
begin
  begin
    insert into public.appointments (customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
    values ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', 'held',
            '2030-01-01 10:00+00', '2030-01-01 10:35+00', 30);
    raise exception 'FAIL: overlapping held appointment was accepted';
  exception when exclusion_violation then
    raise notice 'PASS: held appointment blocks its slot';
  end;
end;
$$;

-- ...a cancelled one does not.
update public.appointments set status = 'cancelled'
where id = 'a0000000-0000-4000-8000-000000000001';

insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2030-01-01 10:00+00', '2030-01-01 10:35+00', 30);
\echo 'PASS: cancelled appointment no longer blocks its slot'

-- Same for an expired hold (held -> expired is the allowed side exit).
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('a0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2030-01-01 11:00+00', '2030-01-01 11:35+00', 30);

do $$
begin
  begin
    insert into public.appointments (customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
    values ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', 'held',
            '2030-01-01 11:00+00', '2030-01-01 11:35+00', 30);
    raise exception 'FAIL: overlapping held appointment was accepted while the hold was live';
  exception when exclusion_violation then
    raise notice 'PASS: held appointment blocks its slot before expiring';
  end;
end;
$$;

update public.appointments set status = 'expired'
where id = 'a0000000-0000-4000-8000-000000000003';

insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('a0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2030-01-01 11:00+00', '2030-01-01 11:35+00', 30);
\echo 'PASS: expired hold no longer blocks its slot'

-- A completed appointment does not block either (not in the predicate).
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('a0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2030-01-01 12:00+00', '2030-01-01 12:35+00', 30);

update public.appointments set status = 'confirmed'
where id = 'a0000000-0000-4000-8000-000000000005';
update public.appointments set status = 'checked_in'
where id = 'a0000000-0000-4000-8000-000000000005';
update public.appointments set status = 'in_service'
where id = 'a0000000-0000-4000-8000-000000000005';
update public.appointments set status = 'completed'
where id = 'a0000000-0000-4000-8000-000000000005';

insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('a0000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2030-01-01 12:00+00', '2030-01-01 12:35+00', 30);
\echo 'PASS: completed appointment no longer blocks its slot'

-- (k) blocked_until includes the clean-up buffer -----------------------------
-- 10:00-10:35 = 30 minutes of service plus a 5 minute buffer.
insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('a0000000-0000-4000-8000-000000000007', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2030-01-02 10:00+00', '2030-01-02 10:35+00', 30);

do $$
begin
  begin
    insert into public.appointments (customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
    values ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', 'held',
            '2030-01-02 10:32+00', '2030-01-02 11:02+00', 25);
    raise exception 'FAIL: appointment overlapping only the clean-up buffer was accepted';
  exception when exclusion_violation then
    raise notice 'PASS: clean-up buffer blocks a start at 10:32 inside 10:00-10:35';
  end;
end;
$$;

insert into public.appointments (id, customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
values ('a0000000-0000-4000-8000-000000000008', '11111111-1111-4111-8111-111111111111',
        '33333333-3333-4333-8333-333333333333', 'held',
        '2030-01-02 10:35+00', '2030-01-02 11:00+00', 25);
\echo 'PASS: appointment starting exactly at blocked_until is accepted'

-- The range trigger rejects blocked_until shorter than the service itself.
do $$
begin
  begin
    insert into public.appointments (customer_id, staff_id, status, starts_at, blocked_until, duration_minutes)
    values ('11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', 'held',
            '2030-01-02 13:00+00', '2030-01-02 13:25+00', 30);
    raise exception 'FAIL: blocked_until shorter than duration_minutes was accepted';
  exception when others then
    if sqlerrm like 'blocked_until must cover the full service duration%' then
      raise notice 'PASS: validate-range trigger rejects blocked_until < starts_at + duration_minutes';
    else
      raise;
    end if;
  end;
end;
$$;

-- (l) append-only ledgers reject update and delete ---------------------------
insert into public.loyalty_ledger (customer_id, kind, points, reason)
values ('11111111-1111-4111-8111-111111111111', 'adjust', 5, 'booking invariants verification');

do $$
begin
  begin
    update public.loyalty_ledger set points = 6
    where reason = 'booking invariants verification';
    raise exception 'FAIL: loyalty_ledger update was accepted';
  exception when others then
    if sqlstate = '23001' then
      raise notice 'PASS: loyalty_ledger update rejected (append-only)';
    else
      raise;
    end if;
  end;

  begin
    delete from public.loyalty_ledger
    where reason = 'booking invariants verification';
    raise exception 'FAIL: loyalty_ledger delete was accepted';
  exception when others then
    if sqlstate = '23001' then
      raise notice 'PASS: loyalty_ledger delete rejected (append-only)';
    else
      raise;
    end if;
  end;
end;
$$;

insert into public.audit_log (action) values ('booking invariants verification');

do $$
begin
  begin
    update public.audit_log set action = 'tampered'
    where action = 'booking invariants verification';
    raise exception 'FAIL: audit_log update was accepted';
  exception when others then
    if sqlstate = '23001' then
      raise notice 'PASS: audit_log update rejected (append-only)';
    else
      raise;
    end if;
  end;

  begin
    delete from public.audit_log
    where action = 'booking invariants verification';
    raise exception 'FAIL: audit_log delete was accepted';
  exception when others then
    if sqlstate = '23001' then
      raise notice 'PASS: audit_log delete rejected (append-only)';
    else
      raise;
    end if;
  end;
end;
$$;

-- (m) staff_services public read: mapping key only, public rows only ----------
-- One visible mapping plus three that must stay hidden, each hidden for exactly
-- one reason: inactive staff, unpublished service, inactive service.
insert into public.staff (id, role_id, display_name, is_active)
values ('b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0',
        (select id from public.roles where code = 'barber'), 'Hidden Barber', false);

insert into public.services (id, slug, name, price_paise, duration_minutes, is_published, is_active)
values ('c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0', 'inactive-service', 'Inactive service',
        15000, 20, true, false);

insert into public.staff_services (staff_id, service_id) values
  -- visible: active staff x published, active service
  ('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'),
  -- hidden: staff member is inactive
  ('b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0', '44444444-4444-4444-8444-444444444444'),
  -- hidden: service is not published
  ('33333333-3333-4333-8333-333333333333', '45454545-4545-4545-8545-454545454545'),
  -- hidden: service is not active
  ('33333333-3333-4333-8333-333333333333', 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0');

set local role anon;

do $$
declare
  n integer;
begin
  select count(*) into n
  from (select staff_id, service_id from public.staff_services) mappings;
  if n <> 1 then
    raise exception 'FAIL: anon saw % staff_services mappings, expected 1', n;
  end if;

  if not exists (
    select 1 from public.staff_services
    where staff_id = '33333333-3333-4333-8333-333333333333'
      and service_id = '44444444-4444-4444-8444-444444444444'
  ) then
    raise exception 'FAIL: anon did not see the public mapping';
  end if;

  if exists (
    select 1 from public.staff_services
    where staff_id = 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0'
  ) then
    raise exception 'FAIL: anon saw a mapping for an inactive staff member';
  end if;

  if exists (
    select 1 from public.staff_services
    where service_id = '45454545-4545-4545-8545-454545454545'
  ) then
    raise exception 'FAIL: anon saw a mapping for an unpublished service';
  end if;

  if exists (
    select 1 from public.staff_services
    where service_id = 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0'
  ) then
    raise exception 'FAIL: anon saw a mapping for an inactive service';
  end if;

  raise notice 'PASS: anon sees only active staff x published+active service mappings';

  begin
    perform created_at from public.staff_services limit 1;
    raise exception 'FAIL: anon could read staff_services.created_at';
  exception when insufficient_privilege then
    raise notice 'PASS: anon cannot read staff_services.created_at';
  end;

  begin
    insert into public.staff_services (staff_id, service_id)
    values ('33333333-3333-4333-8333-333333333333', 'c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0');
    raise exception 'FAIL: anon inserted a staff_services mapping';
  exception when insufficient_privilege then
    raise notice 'PASS: anon cannot insert staff_services mappings';
  end;

  begin
    update public.staff_services set service_id = '44444444-4444-4444-8444-444444444444'
    where staff_id = '33333333-3333-4333-8333-333333333333';
    raise exception 'FAIL: anon updated a staff_services mapping';
  exception when insufficient_privilege then
    raise notice 'PASS: anon cannot update staff_services mappings';
  end;

  begin
    delete from public.staff_services
    where staff_id = '33333333-3333-4333-8333-333333333333';
    raise exception 'FAIL: anon deleted a staff_services mapping';
  exception when insufficient_privilege then
    raise notice 'PASS: anon cannot delete staff_services mappings';
  end;
end;
$$;

reset role;

-- A signed-in customer gets the same public rows and columns as anon.
select set_config(
  'request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  select count(*) into n
  from (select staff_id, service_id from public.staff_services) mappings;
  if n <> 1 then
    raise exception 'FAIL: customer saw % staff_services mappings, expected 1', n;
  end if;
  raise notice 'PASS: customer sees only public staff_services mappings';

  begin
    perform created_at from public.staff_services limit 1;
    raise exception 'FAIL: customer could read staff_services.created_at';
  exception when insufficient_privilege then
    raise notice 'PASS: customer cannot read staff_services.created_at';
  end;
end;
$$;

reset role;

-- Owner, barber and receptionist keep their staff-facing access.
select set_config(
  'request.jwt.claims',
  '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  select count(*) into n
  from (select staff_id, service_id from public.staff_services) mappings;
  if n <> 4 then
    raise exception 'FAIL: owner saw % staff_services mappings, expected 4', n;
  end if;
  raise notice 'PASS: owner still sees all staff_services mappings';
end;
$$;

reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  select count(*) into n
  from (select staff_id, service_id from public.staff_services) mappings;
  if n <> 3 then
    raise exception 'FAIL: barber saw % staff_services mappings, expected own 3', n;
  end if;
  raise notice 'PASS: barber still sees own staff_services mappings';
end;
$$;

reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"abababab-abab-4bab-8bab-abababababab","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
declare
  n integer;
begin
  select count(*) into n
  from (select staff_id, service_id from public.staff_services) mappings;
  if n <> 4 then
    raise exception 'FAIL: receptionist saw % staff_services mappings, expected 4', n;
  end if;
  raise notice 'PASS: receptionist still sees all staff_services mappings';
end;
$$;

reset role;

-- (n) staff_public lists only active, bookable staff --------------------------
-- Three fixtures: active+bookable must be listed; active but not bookable and
-- bookable but inactive must both stay hidden from anon.
insert into public.staff (id, role_id, display_name, is_active, is_bookable)
values
  ('b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1',
   (select id from public.roles where code = 'barber'), 'Bookable Barber', true, true),
  ('b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2',
   (select id from public.roles where code = 'owner'), 'Active Non-bookable Owner', true, false),
  ('b3b3b3b3-b3b3-43b3-83b3-b3b3b3b3b3b3',
   (select id from public.roles where code = 'barber'), 'Bookable but Inactive Barber', false, true);

do $$
begin
  if not exists (
    select 1 from public.staff
    where id = 'b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2' and is_active and not is_bookable
  ) then
    raise exception 'FAIL: the non-bookable fixture is not active on the base table';
  end if;
  raise notice 'PASS: non-bookable staff row is active on the private base table';
end;
$$;

set local role anon;

do $$
declare
  n integer;
begin
  select count(*) into n
  from public.staff_public
  where id in (
    'b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1',
    'b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2',
    'b3b3b3b3-b3b3-43b3-83b3-b3b3b3b3b3b3'
  );
  if n <> 1 then
    raise exception 'FAIL: anon saw % of the staff fixtures, expected only the bookable one', n;
  end if;

  if not exists (
    select 1 from public.staff_public
    where id = 'b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1'
  ) then
    raise exception 'FAIL: anon did not see the active, bookable barber';
  end if;

  if exists (
    select 1 from public.staff_public
    where id = 'b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2'
  ) then
    raise exception 'FAIL: anon saw an active staff member who is not bookable';
  end if;

  if exists (
    select 1 from public.staff_public
    where id = 'b3b3b3b3-b3b3-43b3-83b3-b3b3b3b3b3b3'
  ) then
    raise exception 'FAIL: anon saw an inactive staff member who is bookable';
  end if;

  raise notice 'PASS: staff_public lists only active, bookable staff';
end;
$$;

reset role;

-- (o) OTP and rate-limit storage is service-role only -------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments' and column_name = 'manage_token'
  ) then
    raise exception 'FAIL: appointments.manage_token still exists';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'manage_token_hash'
  ) then
    raise exception 'FAIL: appointments.manage_token_hash is missing';
  end if;

  raise notice 'PASS: manage tokens are stored in manage_token_hash only';
end;
$$;

do $$
declare
  n integer;
begin
  select count(*) into n from public.settings
  where key in (
    'otp_ttl_minutes', 'otp_max_attempts', 'otp_rate_limit_per_hour', 'booking_rate_limit_per_hour'
  );
  if n <> 4 then
    raise exception 'FAIL: expected the 4 OTP/rate-limit settings, found %', n;
  end if;
  raise notice 'PASS: OTP and rate-limit settings defaults exist';
end;
$$;

-- (p) Phase 4 T2: payment link columns and the prepay policy default --------
do $$
declare
  n integer;
begin
  select count(*) into n from information_schema.columns
  where table_schema = 'public' and table_name = 'payments'
    and column_name in ('provider_link_id', 'provider_link_url', 'provider_status');
  if n <> 3 then
    raise exception 'FAIL: expected the 3 payment link columns, found %', n;
  end if;

  if (select value from public.settings where key = 'prepay_required') is distinct from 'false'::jsonb then
    raise exception 'FAIL: prepay_required default is missing or not false';
  end if;

  raise notice 'PASS: payment link columns and the prepay policy default exist';
end;
$$;

set local role anon;

do $$
begin
  begin
    perform 1 from public.otp_codes limit 1;
    raise exception 'FAIL: anon could read otp_codes';
  exception when insufficient_privilege then
    raise notice 'PASS: anon denied on otp_codes';
  end;

  begin
    perform 1 from public.rate_limit_events limit 1;
    raise exception 'FAIL: anon could read rate_limit_events';
  exception when insufficient_privilege then
    raise notice 'PASS: anon denied on rate_limit_events';
  end;
end;
$$;

reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}',
  true
);

set local role authenticated;

do $$
begin
  begin
    perform 1 from public.otp_codes limit 1;
    raise exception 'FAIL: authenticated could read otp_codes';
  exception when insufficient_privilege then
    raise notice 'PASS: authenticated denied on otp_codes';
  end;

  begin
    insert into public.rate_limit_events (action, bucket_key) values ('x', 'y');
    raise exception 'FAIL: authenticated could write rate_limit_events';
  exception when insufficient_privilege then
    raise notice 'PASS: authenticated denied on rate_limit_events';
  end;
end;
$$;

reset role;

rollback;
