-- Phase 7 T3 database invariants: retention and marketing automations A15-A19.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase7_t3_retention_marketing.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- Reference rows and empty owner configuration --------------------------------
do $$
begin
  if (select count(*) from public.message_templates
      where code in ('a15_thank_you_review', 'a16_complaint_alert',
                     'a17_rebooking_nudge', 'a18_win_back', 'a19_festival_greeting')
        and language = 'en') <> 5 then
    raise exception 'FAIL: the A15-A19 templates were not seeded';
  end if;

  if (select count(*) from public.automation_rules
      where code in ('a15_thank_you_review', 'a16_complaint_alert',
                     'a17_rebooking_nudge', 'a18_win_back', 'a19_festival_greeting')) <> 5 then
    raise exception 'FAIL: the A15-A19 rules were not seeded';
  end if;

  if (select value from public.settings where key = 'google_review_url') <> '""'::jsonb then
    raise exception 'FAIL: the Google review URL must be empty (OWNER INPUT NEEDED), never invented';
  end if;

  if (select value ->> 'date' from public.settings where key = 'festival_greeting') <> '' then
    raise exception 'FAIL: the festival date must be empty (OWNER INPUT NEEDED)';
  end if;

  raise notice 'PASS: A15-A19 reference rows exist and owner settings are empty, not invented';
end;
$$;

-- Fixtures -------------------------------------------------------------------
insert into public.customers (id, full_name, mobile) values
  ('c7000001-0000-4000-8000-000000000001', 'T3 Aging', '+919300000001'),
  ('c7000001-0000-4000-8000-000000000002', 'T3 Booked', '+919300000002'),
  ('c7000001-0000-4000-8000-000000000003', 'T3 Recent', '+919300000003'),
  ('c7000001-0000-4000-8000-000000000004', 'T3 Lapsed', '+919300000004'),
  ('c7000001-0000-4000-8000-000000000005', 'T3 Stopped', '+919300000005'),
  ('c7000001-0000-4000-8000-000000000006', 'T3 Never', '+919300000006');

insert into public.staff (id, role_id, display_name, mobile) values
  ('c7000001-0000-4000-8000-000000000011',
   (select id from public.roles where code = 'barber'), 'T3 Barber', '+919300000011');

insert into public.services (id, slug, name, price_paise, duration_minutes, is_published)
values ('c7000001-0000-4000-8000-000000000021', 't3-haircut', 'Haircut', 20000, 30, true);

-- Consent: T3 Aging opted in, T3 Stopped revoked (what STOP writes), T3 Never none.
insert into public.consents (customer_id, type, granted, granted_at, revoked_at) values
  ('c7000001-0000-4000-8000-000000000001', 'marketing_messages', true, now(), null),
  ('c7000001-0000-4000-8000-000000000005', 'marketing_messages', false, now() - interval '10 days', now());

-- Completed visits: inserted held (the status flow requires it), walked to
-- completed with a backdated completed_at. T3 Aging also has an older visit, so
-- "last visit" (not "any visit") is what the candidate query must use.
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise,
   hold_expires_at, manage_token_hash)
values
  ('c7000001-0000-4000-8000-000000000101', 'c7000001-0000-4000-8000-000000000001',
   'c7000001-0000-4000-8000-000000000011', '2031-05-16T10:00:00Z', '2031-05-16T10:35:00Z',
   30, 20000, now() + interval '5 minutes', 't3-hash-101'),
  ('c7000001-0000-4000-8000-000000000102', 'c7000001-0000-4000-8000-000000000001',
   'c7000001-0000-4000-8000-000000000011', '2031-03-07T10:00:00Z', '2031-03-07T10:35:00Z',
   30, 20000, now() + interval '5 minutes', 't3-hash-102'),
  ('c7000001-0000-4000-8000-000000000103', 'c7000001-0000-4000-8000-000000000002',
   'c7000001-0000-4000-8000-000000000011', '2031-05-16T09:00:00Z', '2031-05-16T09:35:00Z',
   30, 20000, now() + interval '5 minutes', 't3-hash-103'),
  ('c7000001-0000-4000-8000-000000000104', 'c7000001-0000-4000-8000-000000000003',
   'c7000001-0000-4000-8000-000000000011', '2031-06-05T10:00:00Z', '2031-06-05T10:35:00Z',
   30, 20000, now() + interval '5 minutes', 't3-hash-104'),
  ('c7000001-0000-4000-8000-000000000105', 'c7000001-0000-4000-8000-000000000004',
   'c7000001-0000-4000-8000-000000000011', '2031-04-06T10:00:00Z', '2031-04-06T10:35:00Z',
   30, 20000, now() + interval '5 minutes', 't3-hash-105');

-- The visit that counts as T3 Aging's last visit.
insert into public.appointment_services (appointment_id, service_id, service_name, price_paise, duration_minutes)
values ('c7000001-0000-4000-8000-000000000101',
        'c7000001-0000-4000-8000-000000000021', 'Haircut', 20000, 30);

update public.appointments set status = 'confirmed'
where id in ('c7000001-0000-4000-8000-000000000101', 'c7000001-0000-4000-8000-000000000102');
update public.appointments set status = 'checked_in'
where id in ('c7000001-0000-4000-8000-000000000101', 'c7000001-0000-4000-8000-000000000102');
update public.appointments set status = 'in_service'
where id in ('c7000001-0000-4000-8000-000000000101', 'c7000001-0000-4000-8000-000000000102');
update public.appointments
set status = 'completed',
    completed_at = case id
      when 'c7000001-0000-4000-8000-000000000101' then '2031-05-16T10:35:00Z'::timestamptz
      else '2031-03-07T10:35:00Z'::timestamptz
    end
where id in ('c7000001-0000-4000-8000-000000000101', 'c7000001-0000-4000-8000-000000000102');

update public.appointments set status = 'confirmed'
where id in ('c7000001-0000-4000-8000-000000000103', 'c7000001-0000-4000-8000-000000000104',
             'c7000001-0000-4000-8000-000000000105');
update public.appointments set status = 'checked_in'
where id in ('c7000001-0000-4000-8000-000000000103', 'c7000001-0000-4000-8000-000000000104',
             'c7000001-0000-4000-8000-000000000105');
update public.appointments set status = 'in_service'
where id in ('c7000001-0000-4000-8000-000000000103', 'c7000001-0000-4000-8000-000000000104',
             'c7000001-0000-4000-8000-000000000105');
update public.appointments
set status = 'completed',
    completed_at = case id
      when 'c7000001-0000-4000-8000-000000000103' then '2031-05-16T09:35:00Z'::timestamptz
      when 'c7000001-0000-4000-8000-000000000104' then '2031-06-05T10:35:00Z'::timestamptz
      else '2031-04-06T10:35:00Z'::timestamptz
    end
where id in ('c7000001-0000-4000-8000-000000000103', 'c7000001-0000-4000-8000-000000000104',
             'c7000001-0000-4000-8000-000000000105');

-- T3 Booked has an upcoming appointment, so it is not inactive.
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise,
   hold_expires_at, manage_token_hash)
values
  ('c7000001-0000-4000-8000-000000000106', 'c7000001-0000-4000-8000-000000000002',
   'c7000001-0000-4000-8000-000000000011', '2031-06-17T10:00:00Z', '2031-06-17T10:35:00Z',
   30, 20000, '2031-06-15T10:05:00Z', 't3-hash-106');

-- (a) A15 candidates ----------------------------------------------------------
do $$
declare
  v_count integer;
begin
  -- The visit completed at 2031-05-16T10:35Z; its 24 h scan window includes it.
  select count(*) into v_count
  from public.list_completed_appointments_missing_a15(
    '2031-05-15T10:35:00Z', '2031-05-16T10:35:00Z', 50)
  where id = 'c7000001-0000-4000-8000-000000000101';

  if v_count <> 1 then
    raise exception 'FAIL: a completed visit in the A15 window was not a candidate';
  end if;

  -- Before the 2 h point (too fresh) it is not due.
  select count(*) into v_count
  from public.list_completed_appointments_missing_a15(
    '2031-05-15T09:35:00Z', '2031-05-16T09:35:00Z', 50)
  where id = 'c7000001-0000-4000-8000-000000000101';

  if v_count <> 0 then
    raise exception 'FAIL: the A15 window ignored its bounds';
  end if;

  -- Once the message is queued the anti-join drops the visit.
  insert into public.notification_outbox (dedupe_key, channel, recipient, scheduled_at)
  values ('a15_thank_you_review:c7000001-0000-4000-8000-000000000101',
          'whatsapp', '+919300000001', '2031-06-15T10:00:00Z');

  select count(*) into v_count
  from public.list_completed_appointments_missing_a15(
    '2031-05-15T10:35:00Z', '2031-05-16T10:35:00Z', 50)
  where id = 'c7000001-0000-4000-8000-000000000101';

  if v_count <> 0 then
    raise exception 'FAIL: a visit with an A15 row was offered again';
  end if;

  raise notice 'PASS: A15 candidates are windowed and de-duplicated by message key';
end;
$$;

-- (b) A17/A18 candidates ------------------------------------------------------
do $$
declare
  v_rows record;
begin
  -- 21..59 days: only T3 Aging (30 days, no upcoming booking).
  select * into v_rows
  from public.list_retention_candidates(
    'a17_rebooking_nudge', 21, 60, '2031-06-15T10:00:00Z', 50)
  where customer_id = 'c7000001-0000-4000-8000-000000000001';

  if v_rows.last_appointment_id <> 'c7000001-0000-4000-8000-000000000101' then
    raise exception 'FAIL: the retention query must use the LAST visit, got %', v_rows.last_appointment_id;
  end if;

  if v_rows.service_slug is distinct from 't3-haircut' then
    raise exception 'FAIL: the previous service slug was not returned, got %', v_rows.service_slug;
  end if;

  -- The booked customer and the too-recent customer are not candidates.
  if exists (
    select 1 from public.list_retention_candidates(
      'a17_rebooking_nudge', 21, 60, '2031-06-15T10:00:00Z', 50)
    where customer_id in ('c7000001-0000-4000-8000-000000000002',
                          'c7000001-0000-4000-8000-000000000003')
  ) then
    raise exception 'FAIL: a booked or recent customer was offered a rebooking nudge';
  end if;

  -- 60+ days: T3 Lapsed appears, and T3 Aging does not (it belongs to A17).
  if not exists (
    select 1 from public.list_retention_candidates(
      'a18_win_back', 60, 3650, '2031-06-15T10:00:00Z', 50)
    where customer_id = 'c7000001-0000-4000-8000-000000000004'
  ) then
    raise exception 'FAIL: a 70-day inactive customer was not a win-back candidate';
  end if;

  if exists (
    select 1 from public.list_retention_candidates(
      'a18_win_back', 60, 3650, '2031-06-15T10:00:00Z', 50)
    where customer_id = 'c7000001-0000-4000-8000-000000000001'
  ) then
    raise exception 'FAIL: a 30-day customer must not be a win-back candidate';
  end if;

  -- A queued nudge for this visit removes the customer from the next scan.
  insert into public.notification_outbox (dedupe_key, channel, recipient, scheduled_at)
  values ('a17_rebooking_nudge:c7000001-0000-4000-8000-000000000001:c7000001-0000-4000-8000-000000000101',
          'whatsapp', '+919300000001', '2031-06-15T10:00:00Z');

  if exists (
    select 1 from public.list_retention_candidates(
      'a17_rebooking_nudge', 21, 60, '2031-06-15T10:00:00Z', 50)
    where customer_id = 'c7000001-0000-4000-8000-000000000001'
  ) then
    raise exception 'FAIL: a customer with a queued nudge was offered again';
  end if;

  raise notice 'PASS: A17/A18 candidates use the last visit, skip booked customers and de-duplicate';
end;
$$;

-- (c) A19 candidates: marketing consent only ----------------------------------
do $$
declare
  v_ids uuid[];
begin
  select array_agg(customer_id) into v_ids
  from public.list_festival_greeting_candidates('a19_festival_greeting:2031-06-15', 50);

  if v_ids is distinct from array['c7000001-0000-4000-8000-000000000001']::uuid[] then
    raise exception 'FAIL: festival candidates must be exactly the opted-in customer, got %', v_ids;
  end if;

  insert into public.notification_outbox (dedupe_key, channel, recipient, scheduled_at)
  values ('a19_festival_greeting:2031-06-15:c7000001-0000-4000-8000-000000000001',
          'whatsapp', '+919300000001', '2031-06-15T10:00:00Z');

  select array_agg(customer_id) into v_ids
  from public.list_festival_greeting_candidates('a19_festival_greeting:2031-06-15', 50);

  if v_ids is not null then
    raise exception 'FAIL: an already greeted customer was offered again, got %', v_ids;
  end if;

  raise notice 'PASS: A19 selects only granted marketing consent and sends once per date';
end;
$$;

-- (d) Feedback token digests are unique when present --------------------------
do $$
begin
  update public.appointments set feedback_token_hash = 't3-token-a'
  where id = 'c7000001-0000-4000-8000-000000000101';

  begin
    update public.appointments set feedback_token_hash = 't3-token-a'
    where id = 'c7000001-0000-4000-8000-000000000102';
    raise exception 'FAIL: a duplicate feedback token digest was accepted';
  exception when unique_violation then
    null;
  end;

  -- Many null rows coexist under the partial index.
  if (select count(*) from public.appointments where feedback_token_hash is null) < 2 then
    raise exception 'FAIL: the partial index must allow several null digests';
  end if;

  raise notice 'PASS: feedback token digests are unique when present and nullable otherwise';
end;
$$;

rollback;
