-- Phase 7 T4 database invariants: operations automations A14, A23, A24, A25, A26.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase7_t4_operations_automations.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- Reference rows and honest empty configuration -------------------------------
do $$
begin
  if (select count(*) from public.message_templates
      where code in ('a14_daily_cash_up', 'a24_low_stock',
                     'a25_weekly_report', 'a26_system_watch')
        and language = 'en') <> 4 then
    raise exception 'FAIL: the A14/A24/A25/A26 templates were not seeded';
  end if;

  if (select count(*) from public.automation_rules
      where code in ('a14_daily_cash_up', 'a23_calendar_sync', 'a24_low_stock',
                     'a25_weekly_report', 'a26_system_watch')) <> 5 then
    raise exception 'FAIL: the operations rules were not seeded';
  end if;

  if (select template_id from public.automation_rules where code = 'a23_calendar_sync') is not null then
    raise exception 'FAIL: A23 is an internal sync and must not have a message template';
  end if;

  if (select value from public.settings where key = 'developer_alert_recipient') <> '""'::jsonb then
    raise exception 'FAIL: the A26 recipient must be empty (OWNER INPUT NEEDED), never invented';
  end if;

  if (select value from public.settings where key = 'cash_up_time') <> '""'::jsonb then
    raise exception 'FAIL: cash_up_time must default to empty (= closing time)';
  end if;

  if (select value from public.settings where key = 'weekly_report_time') <> '"09:00"'::jsonb then
    raise exception 'FAIL: weekly_report_time must default to 09:00';
  end if;

  raise notice 'PASS: operations reference rows exist and owner settings are honest';
end;
$$;

-- A24: one open reorder alert per product, a new episode after a restock ------
insert into public.products (id, sku, name, stock_quantity, reorder_level)
values ('c8000001-0000-4000-8000-000000000001', 'T4-OIL', 'T4 beard oil', 2, 5);

insert into public.product_reorder_alerts (product_id, reorder_level, stock_quantity)
values ('c8000001-0000-4000-8000-000000000001', 5, 2);

do $$
begin
  begin
    insert into public.product_reorder_alerts (product_id, reorder_level, stock_quantity)
    values ('c8000001-0000-4000-8000-000000000001', 5, 2);
    raise exception 'FAIL: two open reorder alerts were allowed for one product';
  exception when unique_violation then
    raise notice 'PASS: one open reorder alert per product';
  end;
end;
$$;

update public.product_reorder_alerts
set resolved_at = now(), resolved_reason = 'restocked'
where product_id = 'c8000001-0000-4000-8000-000000000001';

insert into public.product_reorder_alerts (product_id, reorder_level, stock_quantity)
values ('c8000001-0000-4000-8000-000000000001', 5, 2);

do $$
begin
  if (select count(*) from public.product_reorder_alerts
      where product_id = 'c8000001-0000-4000-8000-000000000001') <> 2 then
    raise exception 'FAIL: the next low-stock episode did not open a new alert';
  end if;

  raise notice 'PASS: a restock resolves the episode and the next drop opens a new one';
end;
$$;

-- A23: calendar event ids and the candidate query ----------------------------
insert into public.customers (id, full_name, mobile)
values ('c8000001-0000-4000-8000-000000000011', 'T4 Customer', '+919400000011');

insert into public.staff (id, role_id, display_name)
values ('c8000001-0000-4000-8000-000000000021',
        (select id from public.roles where code = 'barber'), 'T4 Barber');

insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes,
   price_paise, hold_expires_at, manage_token_hash)
values
  ('c8000001-0000-4000-8000-000000000101',
   'c8000001-0000-4000-8000-000000000011',
   'c8000001-0000-4000-8000-000000000021',
   '2031-07-01T10:00:00Z', '2031-07-01T10:30:00Z', 30, 20000,
   now() + interval '5 minutes', 't4-manage-hash-101');

update public.appointments set status = 'confirmed'
where id = 'c8000001-0000-4000-8000-000000000101';

insert into public.appointment_calendar_events
  (appointment_id, staff_id, provider, external_event_id, synced_starts_at)
values
  ('c8000001-0000-4000-8000-000000000101',
   'c8000001-0000-4000-8000-000000000021',
   'fake', 't4-evt-101', '2031-07-01T10:00:00Z');

do $$
begin
  if exists (
    select 1
    from public.list_calendar_sync_candidates(
      'fake', '2031-06-30T00:00:00Z', '2031-08-01T00:00:00Z', 100
    )
    where appointment_id = 'c8000001-0000-4000-8000-000000000101'
  ) then
    raise exception 'FAIL: a synced appointment is still a candidate';
  end if;

  raise notice 'PASS: a synced appointment drops out of the candidate list';
end;
$$;

-- Reschedule: the stored start is stale, so it needs an upsert.
update public.appointments
set starts_at = '2031-07-02T10:00:00Z', blocked_until = '2031-07-02T10:30:00Z'
where id = 'c8000001-0000-4000-8000-000000000101';

do $$
begin
  if not exists (
    select 1
    from public.list_calendar_sync_candidates(
      'fake', '2031-06-30T00:00:00Z', '2031-08-01T00:00:00Z', 100
    )
    where appointment_id = 'c8000001-0000-4000-8000-000000000101'
      and kind = 'upsert'
  ) then
    raise exception 'FAIL: a rescheduled appointment is not an upsert candidate';
  end if;

  raise notice 'PASS: a reschedule is an upsert candidate';
end;
$$;

-- Cancel: the event must be deleted.
update public.appointments
set status = 'cancelled', cancelled_at = now()
where id = 'c8000001-0000-4000-8000-000000000101';

do $$
begin
  if not exists (
    select 1
    from public.list_calendar_sync_candidates(
      'fake', '2031-06-30T00:00:00Z', '2031-08-01T00:00:00Z', 100
    )
    where appointment_id = 'c8000001-0000-4000-8000-000000000101'
      and kind = 'delete'
  ) then
    raise exception 'FAIL: a cancelled appointment with an event is not a delete candidate';
  end if;

  raise notice 'PASS: a cancel is a delete candidate';
end;
$$;

-- The external event id is unique per provider, so one event is one row.
do $$
begin
  begin
    insert into public.appointment_calendar_events
      (appointment_id, staff_id, provider, external_event_id, synced_starts_at)
    values
      ('c8000001-0000-4000-8000-000000000101',
       'c8000001-0000-4000-8000-000000000021',
       'fake', 't4-evt-101', '2031-07-03T10:00:00Z');
    raise exception 'FAIL: a duplicate external event id was allowed';
  exception when unique_violation then
    raise notice 'PASS: external event ids are unique';
  end;
end;
$$;

rollback;
