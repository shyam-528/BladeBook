-- Phase 5 T8 (pre-Phase-6 hardening): the transactional booking RPCs.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase5_t8_booking_outbox_transactions.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back. The failure cases
-- delete a required automation rule inside a sub-block and call the RPC there:
-- when the RPC raises, Postgres rolls the sub-block back (rule restored,
-- appointment untouched), which is exactly the atomicity being asserted.

\set ON_ERROR_STOP on

begin;

-- Fixtures -------------------------------------------------------------------
insert into public.customers (id, full_name, mobile) values
  ('b8000000-0000-4000-8000-000000000001', 'Guest (online hold)', '0000000000'),
  ('b8000000-0000-4000-8000-000000000002', 'T8 Customer', '+919100000099');

insert into public.staff (id, role_id, display_name, mobile) values
  ('b8000000-0000-4000-8000-000000000011',
   (select id from public.roles where code = 'barber'), 'T8 Barber', '+919100000011');

insert into public.services (id, slug, name, price_paise, duration_minutes, is_published)
values
  ('b8000000-0000-4000-8000-000000000021', 't8-haircut', 'Haircut', 20000, 30, true);

insert into public.staff_services (staff_id, service_id)
values ('b8000000-0000-4000-8000-000000000011', 'b8000000-0000-4000-8000-000000000021');

-- One held row per confirm scenario (live hold vs expired hold), guest-owned.
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise,
   hold_expires_at, manage_token_hash)
values
  ('b8000000-0000-4000-8000-000000000101', 'b8000000-0000-4000-8000-000000000001',
   'b8000000-0000-4000-8000-000000000011', '2031-03-10T05:00:00Z', '2031-03-10T05:35:00Z',
   30, 20000, '2031-03-01T00:05:00Z', 't8-hash-101'),
  ('b8000000-0000-4000-8000-000000000102', 'b8000000-0000-4000-8000-000000000001',
   'b8000000-0000-4000-8000-000000000011', '2031-03-11T05:00:00Z', '2031-03-11T05:35:00Z',
   30, 20000, '2031-03-01T00:05:00Z', 't8-hash-102'),
  ('b8000000-0000-4000-8000-000000000103', 'b8000000-0000-4000-8000-000000000001',
   'b8000000-0000-4000-8000-000000000011', '2031-03-12T05:00:00Z', '2031-03-12T05:35:00Z',
   30, 20000, '2031-02-28T23:59:00Z', 't8-hash-103');

-- Confirmed rows for the cancel scenarios.
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise,
   manage_token_hash)
values
  ('b8000000-0000-4000-8000-000000000104', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-13T05:00:00Z', '2031-03-13T05:35:00Z',
   30, 20000, 't8-hash-104'),
  ('b8000000-0000-4000-8000-000000000105', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-14T05:00:00Z', '2031-03-14T05:35:00Z',
   30, 20000, 't8-hash-105'),
  ('b8000000-0000-4000-8000-000000000106', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-15T05:00:00Z', '2031-03-15T05:35:00Z',
   30, 20000, 't8-hash-106'),
  ('b8000000-0000-4000-8000-000000000107', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-17T05:00:00Z', '2031-03-17T05:35:00Z',
   30, 20000, 't8-hash-107'),
  ('b8000000-0000-4000-8000-000000000108', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-19T05:00:00Z', '2031-03-19T05:35:00Z',
   30, 20000, 't8-hash-108'),
  ('b8000000-0000-4000-8000-000000000109', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-19T06:00:00Z', '2031-03-19T06:35:00Z',
   30, 20000, 't8-hash-109');

update public.appointments set status = 'confirmed'
where id in (
  'b8000000-0000-4000-8000-000000000104', 'b8000000-0000-4000-8000-000000000105',
  'b8000000-0000-4000-8000-000000000106', 'b8000000-0000-4000-8000-000000000107',
  'b8000000-0000-4000-8000-000000000108', 'b8000000-0000-4000-8000-000000000109'
);

-- Service snapshots for every fixture appointment.
insert into public.appointment_services (appointment_id, service_id, service_name, price_paise, duration_minutes)
select a.id, 'b8000000-0000-4000-8000-000000000021', 'Haircut', 20000, 30
from public.appointments a
where a.id::text like 'b8000000-0000-4000-8000-0000000001%';

-- Pending reminders the cancel/reschedule scenarios must supersede. The
-- cancel-ok A2 carries token material to prove the payload is scrubbed.
insert into public.notification_outbox (dedupe_key, customer_id, appointment_id, channel, recipient, payload)
values
  (
    'a2_day_before_reminder:b8000000-0000-4000-8000-000000000104:'
      || floor(extract(epoch from timestamptz '2031-03-13T05:00:00Z'))::bigint,
    'b8000000-0000-4000-8000-000000000002',
    'b8000000-0000-4000-8000-000000000104', 'whatsapp', '+919100000099',
    '{"manage_url": "http://localhost:3000/my-bookings?token=raw-secret", "calendar_line": "Add to calendar: http://x.test/c?token=raw-secret"}'::jsonb
  ),
  (
    'a3_final_reminder:b8000000-0000-4000-8000-000000000104:'
      || floor(extract(epoch from timestamptz '2031-03-13T05:00:00Z'))::bigint,
    'b8000000-0000-4000-8000-000000000002',
    'b8000000-0000-4000-8000-000000000104', 'whatsapp', '+919100000099',
    '{"staff_name": "T8 Barber"}'::jsonb
  ),
  (
    'a2_day_before_reminder:b8000000-0000-4000-8000-000000000105:1',
    'b8000000-0000-4000-8000-000000000002',
    'b8000000-0000-4000-8000-000000000105', 'whatsapp', '+919100000099', '{}'::jsonb
  ),
  (
    'a2_day_before_reminder:b8000000-0000-4000-8000-000000000106:1',
    'b8000000-0000-4000-8000-000000000002',
    'b8000000-0000-4000-8000-000000000106', 'whatsapp', '+919100000099', '{}'::jsonb
  ),
  (
    'a2_day_before_reminder:b8000000-0000-4000-8000-000000000107:1',
    'b8000000-0000-4000-8000-000000000002',
    'b8000000-0000-4000-8000-000000000107', 'whatsapp', '+919100000099', '{}'::jsonb
  );

-- (a) Confirm: held -> confirmed and the A1 row land together.
do $$
declare
  v_ok boolean;
  v_status public.appointment_status;
  v_customer uuid;
  v_hold timestamptz;
  v_row public.notification_outbox%rowtype;
begin
  select public.confirm_booking_with_confirmation(
    'b8000000-0000-4000-8000-000000000101',
    'b8000000-0000-4000-8000-000000000002',
    timestamptz '2031-03-01T00:00:00Z',
    'http://localhost:3000/my-bookings',
    'Add to calendar: http://localhost:3000/api/v1/bookings/x/calendar.ics?token=t8-token'
  ) into v_ok;

  if not v_ok then
    raise exception 'FAIL: confirm RPC returned false for a live hold';
  end if;

  select status, customer_id, hold_expires_at into v_status, v_customer, v_hold
  from public.appointments where id = 'b8000000-0000-4000-8000-000000000101';

  if v_status <> 'confirmed' or v_customer <> 'b8000000-0000-4000-8000-000000000002'
     or v_hold is not null then
    raise exception 'FAIL: confirm left status/customer/hold as %/%/%', v_status, v_customer, v_hold;
  end if;

  select * into v_row from public.notification_outbox
  where dedupe_key = 'a1_booking_confirmation:b8000000-0000-4000-8000-000000000101';

  if not found then
    raise exception 'FAIL: confirm committed without its A1 row';
  end if;

  if v_row.status <> 'pending' or v_row.recipient <> '+919100000099'
     or v_row.customer_id <> 'b8000000-0000-4000-8000-000000000002'
     or v_row.channel <> 'whatsapp'
     or v_row.template_id is distinct from (
       select template_id from public.automation_rules where code = 'a1_booking_confirmation')
     or v_row.scheduled_at <> timestamptz '2031-03-01T00:00:00Z' then
    raise exception 'FAIL: A1 row mismatch: %', v_row;
  end if;

  if v_row.payload ->> 'staff_name' <> 'T8 Barber'
     or v_row.payload ->> 'services' <> 'Haircut'
     or v_row.payload ->> 'amountPaise' <> '20000'
     or v_row.payload ->> 'manage_url' <> 'http://localhost:3000/my-bookings'
     or v_row.payload ->> 'calendar_line' not like '%token=t8-token%'
     or v_row.payload ->> 'startsAt' not like '2031-03-10T05:00:00%' then
    raise exception 'FAIL: A1 payload mismatch: %', v_row.payload;
  end if;

  raise notice 'PASS: confirm writes the appointment and its A1 row together';
end;
$$;

-- (b) Confirm guards: an expired hold and an already-confirmed row are false,
-- with no A1 written by the losing call.
do $$
declare
  v_ok boolean;
begin
  select public.confirm_booking_with_confirmation(
    'b8000000-0000-4000-8000-000000000103',
    'b8000000-0000-4000-8000-000000000002',
    timestamptz '2031-03-01T00:00:00Z',
    'http://localhost:3000/my-bookings', ''
  ) into v_ok;

  if v_ok then
    raise exception 'FAIL: an expired hold was confirmed';
  end if;

  if (select status from public.appointments
      where id = 'b8000000-0000-4000-8000-000000000103') <> 'held' then
    raise exception 'FAIL: the expired hold changed state';
  end if;

  if exists (select 1 from public.notification_outbox
             where dedupe_key = 'a1_booking_confirmation:b8000000-0000-4000-8000-000000000103') then
    raise exception 'FAIL: an A1 row exists for the expired hold';
  end if;

  select public.confirm_booking_with_confirmation(
    'b8000000-0000-4000-8000-000000000101',
    'b8000000-0000-4000-8000-000000000002',
    timestamptz '2031-03-01T00:00:00Z',
    'http://localhost:3000/my-bookings', ''
  ) into v_ok;

  if v_ok then
    raise exception 'FAIL: an already-confirmed booking was confirmed again';
  end if;

  if (select count(*) from public.notification_outbox
      where dedupe_key = 'a1_booking_confirmation:b8000000-0000-4000-8000-000000000101') <> 1 then
    raise exception 'FAIL: the lost confirm wrote a second A1 row';
  end if;

  raise notice 'PASS: confirm guards refuse expired/already-confirmed rows without writing A1';
end;
$$;

-- (c) Confirm rollback: delete the A1 rule inside the sub-block, then confirm.
-- The RPC must raise (P0001) and the appointment must be untouched afterwards.
do $$
declare
  v_succeeded boolean := false;
  v_state text;
  v_status public.appointment_status;
  v_customer uuid;
begin
  begin
    delete from public.automation_rules where code = 'a1_booking_confirmation';
    perform public.confirm_booking_with_confirmation(
      'b8000000-0000-4000-8000-000000000102',
      'b8000000-0000-4000-8000-000000000002',
      timestamptz '2031-03-01T00:00:00Z',
      'http://localhost:3000/my-bookings', ''
    );
    v_succeeded := true;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
  end;

  if v_succeeded then
    raise exception 'FAIL: confirm succeeded with no A1 rule';
  end if;

  if v_state <> 'P0001' then
    raise exception 'FAIL: confirm with no A1 rule raised %, expected P0001', v_state;
  end if;

  select status, customer_id into v_status, v_customer
  from public.appointments where id = 'b8000000-0000-4000-8000-000000000102';

  if v_status <> 'held' or v_customer <> 'b8000000-0000-4000-8000-000000000001' then
    raise exception 'FAIL: failed confirm changed the appointment (%/%)', v_status, v_customer;
  end if;

  if exists (select 1 from public.notification_outbox
             where dedupe_key = 'a1_booking_confirmation:b8000000-0000-4000-8000-000000000102') then
    raise exception 'FAIL: failed confirm left an A1 row behind';
  end if;

  if not exists (select 1 from public.automation_rules where code = 'a1_booking_confirmation') then
    raise exception 'FAIL: the sub-block rollback did not restore the deleted rule';
  end if;

  raise notice 'PASS: failed A1 insert rolls the confirm back (still held, guest customer, no A1)';
end;
$$;

-- (d) Cancel: status change, superseded reminders (scrubbed) and both A4 rows
-- land together; a second call is a false no-op with no second notices.
do $$
declare
  v_ok boolean;
  v_appt public.appointments%rowtype;
  v_a2 public.notification_outbox%rowtype;
  v_customer_row public.notification_outbox%rowtype;
  v_barber_row public.notification_outbox%rowtype;
begin
  select public.cancel_booking_with_change_notices(
    'b8000000-0000-4000-8000-000000000104',
    timestamptz '2031-03-01T01:00:00Z',
    'customer_cancelled',
    'http://localhost:3000/my-bookings',
    'Asia/Kolkata'
  ) into v_ok;

  if not v_ok then
    raise exception 'FAIL: cancel RPC returned false for a confirmed booking';
  end if;

  select * into v_appt from public.appointments
  where id = 'b8000000-0000-4000-8000-000000000104';

  if v_appt.status <> 'cancelled'
     or v_appt.cancelled_at <> timestamptz '2031-03-01T01:00:00Z'
     or v_appt.cancel_reason <> 'customer_cancelled' then
    raise exception 'FAIL: cancel left %', v_appt;
  end if;

  select * into v_a2 from public.notification_outbox
  where appointment_id = 'b8000000-0000-4000-8000-000000000104'
    and dedupe_key like 'a2_day_before_reminder:%';

  if v_a2.status <> 'cancelled' or v_a2.last_error <> 'superseded_by_booking_change' then
    raise exception 'FAIL: pending A2 was not superseded: %', v_a2.status;
  end if;

  if v_a2.payload ->> 'calendar_line' <> ''
     or v_a2.payload::text like '%raw-secret%' then
    raise exception 'FAIL: superseded payload was not scrubbed: %', v_a2.payload;
  end if;

  if (select status from public.notification_outbox
      where appointment_id = 'b8000000-0000-4000-8000-000000000104'
        and dedupe_key like 'a3_final_reminder:%') <> 'cancelled' then
    raise exception 'FAIL: pending A3 was not superseded';
  end if;

  select * into v_customer_row from public.notification_outbox
  where dedupe_key = 'a4_booking_change:b8000000-0000-4000-8000-000000000104:cancelled';

  if not found or v_customer_row.recipient <> '+919100000099'
     or v_customer_row.customer_id <> 'b8000000-0000-4000-8000-000000000002'
     or v_customer_row.payload ->> 'changeType' <> 'cancelled'
     or v_customer_row.payload ->> 'staff_name' <> 'T8 Barber'
     or v_customer_row.payload ->> 'change_summary' not like '%was cancelled%' then
    raise exception 'FAIL: customer A4 mismatch';
  end if;

  select * into v_barber_row from public.notification_outbox
  where dedupe_key = 'a4_barber_change:b8000000-0000-4000-8000-000000000104:cancelled';

  if not found or v_barber_row.recipient <> '+919100000011'
     or v_barber_row.customer_id is not null
     or v_barber_row.channel <> 'whatsapp'
     or v_barber_row.payload ->> 'customer_name' <> 'T8 Customer'
     or v_barber_row.payload ->> 'staff_name' <> 'T8 Barber' then
    raise exception 'FAIL: barber A4 mismatch';
  end if;

  select public.cancel_booking_with_change_notices(
    'b8000000-0000-4000-8000-000000000104',
    timestamptz '2031-03-01T02:00:00Z',
    'customer_cancelled',
    'http://localhost:3000/my-bookings',
    'Asia/Kolkata'
  ) into v_ok;

  if v_ok then
    raise exception 'FAIL: a second cancel claimed the transition again';
  end if;

  if (select count(*) from public.notification_outbox
      where appointment_id = 'b8000000-0000-4000-8000-000000000104'
        and dedupe_key like 'a4_%') <> 2 then
    raise exception 'FAIL: the second cancel wrote more A4 rows';
  end if;

  raise notice 'PASS: cancel + superseded reminders + both A4 rows commit together, once';
end;
$$;

-- (e) Cancel rollback: delete the barber A4 rule inside the sub-block. The
-- whole cancel must roll back: still confirmed, reminder still pending, no A4.
do $$
declare
  v_succeeded boolean := false;
  v_state text;
  v_status public.appointment_status;
  v_cancelled_at timestamptz;
begin
  begin
    delete from public.automation_rules where code = 'a4_barber_change';
    perform public.cancel_booking_with_change_notices(
      'b8000000-0000-4000-8000-000000000105',
      timestamptz '2031-03-01T01:00:00Z',
      'customer_cancelled',
      'http://localhost:3000/my-bookings',
      'Asia/Kolkata'
    );
    v_succeeded := true;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
  end;

  if v_succeeded then
    raise exception 'FAIL: cancel succeeded with no a4_barber_change rule';
  end if;

  if v_state <> 'P0001' then
    raise exception 'FAIL: cancel with no barber rule raised %, expected P0001', v_state;
  end if;

  select status, cancelled_at into v_status, v_cancelled_at
  from public.appointments where id = 'b8000000-0000-4000-8000-000000000105';

  if v_status <> 'confirmed' or v_cancelled_at is not null then
    raise exception 'FAIL: failed cancel changed the appointment (%/%)', v_status, v_cancelled_at;
  end if;

  if (select status from public.notification_outbox
      where appointment_id = 'b8000000-0000-4000-8000-000000000105'
        and dedupe_key like 'a2_day_before_reminder:%') <> 'pending' then
    raise exception 'FAIL: failed cancel superseded the pending reminder anyway';
  end if;

  if exists (select 1 from public.notification_outbox
             where appointment_id = 'b8000000-0000-4000-8000-000000000105'
               and dedupe_key like 'a4_%') then
    raise exception 'FAIL: failed cancel left A4 rows behind';
  end if;

  raise notice 'PASS: failed barber A4 insert rolls the cancel back (still confirmed, A2 pending, no A4)';
end;
$$;

-- (f) Reschedule: move, superseded reminder and both A4 rows land together.
do $$
declare
  v_result text;
  v_appt public.appointments%rowtype;
  v_customer_row public.notification_outbox%rowtype;
begin
  select public.reschedule_booking_with_change_notices(
    'b8000000-0000-4000-8000-000000000106',
    timestamptz '2031-03-01T01:00:00Z',
    timestamptz '2031-03-16T05:00:00Z',
    timestamptz '2031-03-16T05:35:00Z',
    'b8000000-0000-4000-8000-000000000011',
    30,
    21000,
    'http://localhost:3000/my-bookings',
    'Asia/Kolkata'
  ) into v_result;

  if v_result <> 'ok' then
    raise exception 'FAIL: reschedule RPC returned %', v_result;
  end if;

  select * into v_appt from public.appointments
  where id = 'b8000000-0000-4000-8000-000000000106';

  if v_appt.starts_at <> timestamptz '2031-03-16T05:00:00Z'
     or v_appt.blocked_until <> timestamptz '2031-03-16T05:35:00Z'
     or v_appt.price_paise <> 21000
     or v_appt.status <> 'confirmed' then
    raise exception 'FAIL: reschedule left %', v_appt;
  end if;

  if (select status from public.notification_outbox
      where appointment_id = 'b8000000-0000-4000-8000-000000000106'
        and dedupe_key like 'a2_day_before_reminder:%') <> 'cancelled' then
    raise exception 'FAIL: the old reminder was not superseded';
  end if;

  select * into v_customer_row from public.notification_outbox
  where dedupe_key = 'a4_booking_change:b8000000-0000-4000-8000-000000000106:rescheduled:'
    || floor(extract(epoch from timestamptz '2031-03-16T05:00:00Z'))::bigint;

  if not found
     or v_customer_row.payload ->> 'changeType' <> 'rescheduled'
     or v_customer_row.payload ->> 'previousStartsAt' not like '2031-03-15T05:00:00%'
     or v_customer_row.payload ->> 'startsAt' not like '2031-03-16T05:00:00%'
     or v_customer_row.payload ->> 'change_summary' not like '%moved from%'
     or v_customer_row.payload ->> 'change_summary' not like '%with T8 Barber.%' then
    raise exception 'FAIL: reschedule customer A4 mismatch: %', v_customer_row.payload;
  end if;

  if not exists (select 1 from public.notification_outbox
                 where dedupe_key = 'a4_barber_change:b8000000-0000-4000-8000-000000000106:rescheduled:'
                   || floor(extract(epoch from timestamptz '2031-03-16T05:00:00Z'))::bigint) then
    raise exception 'FAIL: reschedule barber A4 row is missing';
  end if;

  raise notice 'PASS: reschedule + superseded reminder + both A4 rows commit together';
end;
$$;

-- (g) Reschedule rollback on a missing customer rule, and the exclusion
-- constraint still refusing an overlapping move atomically.
do $$
declare
  v_succeeded boolean := false;
  v_state text;
  v_starts timestamptz;
begin
  begin
    delete from public.automation_rules where code = 'a4_booking_change';
    perform public.reschedule_booking_with_change_notices(
      'b8000000-0000-4000-8000-000000000107',
      timestamptz '2031-03-01T01:00:00Z',
      timestamptz '2031-03-18T05:00:00Z',
      timestamptz '2031-03-18T05:35:00Z',
      'b8000000-0000-4000-8000-000000000011',
      30, 20000,
      'http://localhost:3000/my-bookings',
      'Asia/Kolkata'
    );
    v_succeeded := true;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
  end;

  if v_succeeded then
    raise exception 'FAIL: reschedule succeeded with no a4_booking_change rule';
  end if;

  if v_state <> 'P0001' then
    raise exception 'FAIL: reschedule with no customer rule raised %, expected P0001', v_state;
  end if;

  select starts_at into v_starts from public.appointments
  where id = 'b8000000-0000-4000-8000-000000000107';

  if v_starts <> timestamptz '2031-03-17T05:00:00Z' then
    raise exception 'FAIL: failed reschedule moved the booking to %', v_starts;
  end if;

  if (select status from public.notification_outbox
      where appointment_id = 'b8000000-0000-4000-8000-000000000107') <> 'pending' then
    raise exception 'FAIL: failed reschedule superseded the pending reminder anyway';
  end if;

  if exists (select 1 from public.notification_outbox
             where appointment_id = 'b8000000-0000-4000-8000-000000000107'
               and dedupe_key like 'a4_%') then
    raise exception 'FAIL: failed reschedule left A4 rows behind';
  end if;

  raise notice 'PASS: failed customer A4 insert rolls the reschedule back (old time kept, A2 pending, no A4)';

  -- Overlapping move: the exclusion constraint raises 23P01 inside the RPC.
  v_succeeded := false;
  v_state := null;

  begin
    perform public.reschedule_booking_with_change_notices(
      'b8000000-0000-4000-8000-000000000108',
      timestamptz '2031-03-01T01:00:00Z',
      timestamptz '2031-03-19T06:15:00Z',
      timestamptz '2031-03-19T06:50:00Z',
      'b8000000-0000-4000-8000-000000000011',
      30, 20000,
      'http://localhost:3000/my-bookings',
      'Asia/Kolkata'
    );
    v_succeeded := true;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
  end;

  if v_succeeded then
    raise exception 'FAIL: an overlapping reschedule was accepted';
  end if;

  if v_state <> '23P01' then
    raise exception 'FAIL: overlapping reschedule raised %, expected 23P01', v_state;
  end if;

  select starts_at into v_starts from public.appointments
  where id = 'b8000000-0000-4000-8000-000000000108';

  if v_starts <> timestamptz '2031-03-19T05:00:00Z' then
    raise exception 'FAIL: the conflicting reschedule moved the booking to %', v_starts;
  end if;

  raise notice 'PASS: no_double_booking still refuses an overlapping reschedule atomically (23P01)';
end;
$$;

-- (h) Healing-sweep candidates: confirmed and checked-in without A1 are
-- offered; cancelled and already-queued ones are not.
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise,
   manage_token_hash)
values
  ('b8000000-0000-4000-8000-000000000120', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-20T05:00:00Z', '2031-03-20T05:35:00Z',
   30, 20000, 't8-hash-120'),
  ('b8000000-0000-4000-8000-000000000121', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-21T05:00:00Z', '2031-03-21T05:35:00Z',
   30, 20000, 't8-hash-121'),
  ('b8000000-0000-4000-8000-000000000122', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-22T05:00:00Z', '2031-03-22T05:35:00Z',
   30, 20000, 't8-hash-122'),
  ('b8000000-0000-4000-8000-000000000123', 'b8000000-0000-4000-8000-000000000002',
   'b8000000-0000-4000-8000-000000000011', '2031-03-23T05:00:00Z', '2031-03-23T05:35:00Z',
   30, 20000, 't8-hash-123');

update public.appointments set status = 'confirmed'
where id::text like 'b8000000-0000-4000-8000-00000000012%';

update public.appointments set status = 'checked_in'
where id = 'b8000000-0000-4000-8000-000000000121';

update public.appointments set status = 'cancelled', cancelled_at = now()
where id = 'b8000000-0000-4000-8000-000000000122';

insert into public.notification_outbox (dedupe_key, appointment_id, channel, recipient, status)
values
  ('a1_booking_confirmation:b8000000-0000-4000-8000-000000000123',
   'b8000000-0000-4000-8000-000000000123', 'whatsapp', '+919100000099', 'cancelled');

do $$
declare
  v_ids uuid[];
begin
  select array_agg(id) into v_ids
  from public.list_confirmed_appointments_missing_a1(array['confirmed', 'checked_in'], 100);

  if not ('b8000000-0000-4000-8000-000000000120' = any (v_ids)) then
    raise exception 'FAIL: confirmed appointment without A1 is not a sweep candidate';
  end if;

  if not ('b8000000-0000-4000-8000-000000000121' = any (v_ids)) then
    raise exception 'FAIL: checked-in appointment without A1 is not a sweep candidate';
  end if;

  if 'b8000000-0000-4000-8000-000000000122' = any (v_ids) then
    raise exception 'FAIL: a cancelled appointment is a sweep candidate';
  end if;

  if 'b8000000-0000-4000-8000-000000000123' = any (v_ids) then
    raise exception 'FAIL: an appointment with a (cancelled) A1 row is a sweep candidate again';
  end if;

  if 'b8000000-0000-4000-8000-000000000101' = any (v_ids) then
    raise exception 'FAIL: the transactionally confirmed appointment is missing its A1 candidate-wise';
  end if;

  raise notice 'PASS: sweep candidates are confirmed/checked-in without A1 only';
end;
$$;

-- (i) Only service_role may call any of the new functions.
do $$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'public.confirm_booking_with_confirmation(uuid,uuid,timestamp with time zone,text,text)',
    'public.cancel_booking_with_change_notices(uuid,timestamp with time zone,text,text,text)',
    'public.reschedule_booking_with_change_notices(uuid,timestamp with time zone,timestamp with time zone,timestamp with time zone,uuid,integer,integer,text,text)',
    'public.list_confirmed_appointments_missing_a1(text[],integer)',
    'private.queue_booking_change_notices(uuid,uuid,uuid,timestamp with time zone,timestamp with time zone,text,timestamp with time zone,text,text)'
  ]
  loop
    if has_function_privilege('anon', v_sig, 'execute')
       or has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception 'FAIL: anon/authenticated can execute %', v_sig;
    end if;

    if not has_function_privilege('service_role', v_sig, 'execute') then
      raise exception 'FAIL: service_role cannot execute %', v_sig;
    end if;
  end loop;

  raise notice 'PASS: all booking-transaction functions are service_role only';
end;
$$;

rollback;
