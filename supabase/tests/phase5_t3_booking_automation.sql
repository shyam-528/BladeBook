-- Phase 5 T3 database invariants: the seeded A1-A4 templates and rules, and
-- the outbox states the supersede logic relies on.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase5_t3_booking_automation.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- (a) The five templates exist and every {{ placeholder }} in a body is
--     declared in its variables array (a provider template with shifted
--     parameters would otherwise send wrong values).
do $$
declare
  t record;
  placeholder text;
begin
  for t in
    select code, body, variables
    from public.message_templates
    where code in (
      'a1_booking_confirmation',
      'a2_day_before_reminder',
      'a3_final_reminder',
      'a4_booking_change',
      'a4_barber_change'
    )
  loop
    for placeholder in
      select distinct match[1]
      from regexp_matches(t.body, '\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}', 'g') as match
    loop
      if not (t.variables ? placeholder) then
        raise exception 'FAIL: template % uses {{%}} without declaring it', t.code, placeholder;
      end if;
    end loop;
  end loop;

  if (select count(*) from public.message_templates
      where code in ('a1_booking_confirmation', 'a2_day_before_reminder',
                     'a3_final_reminder', 'a4_booking_change', 'a4_barber_change')) <> 5 then
    raise exception 'FAIL: not all A1-A4 templates were seeded';
  end if;

  raise notice 'PASS: A1-A4 templates exist and only use declared variables';
end;
$$;

-- (b) The rules exist, are enabled and carry the SPEC timing.
do $$
declare
  v_a2 integer;
  v_a3 integer;
begin
  if (select count(*) from public.automation_rules
      where code in ('a1_booking_confirmation', 'a2_day_before_reminder',
                     'a3_final_reminder', 'a4_booking_change', 'a4_barber_change')
        and is_enabled) <> 5 then
    raise exception 'FAIL: not all A1-A4 rules were seeded enabled';
  end if;

  select timing_offset_minutes into v_a2
  from public.automation_rules where code = 'a2_day_before_reminder';
  select timing_offset_minutes into v_a3
  from public.automation_rules where code = 'a3_final_reminder';

  if v_a2 <> -1440 or v_a3 <> -120 then
    raise exception 'FAIL: A2/A3 timing is % / %, expected -1440 / -120', v_a2, v_a3;
  end if;

  raise notice 'PASS: A1-A4 rules are enabled with the expected timing';
end;
$$;

-- (c) A superseded (cancelled) row is never claimed, even when due.
insert into public.notification_outbox (id, dedupe_key, channel, recipient, scheduled_at, status)
values
  ('a5300000-0000-4000-8000-000000000001', 't3:superseded', 'whatsapp', '+919100000021',
   now() - interval '2 minutes', 'cancelled');

do $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.claim_notification_outbox('t3-worker', 100, now())
  where id = 'a5300000-0000-4000-8000-000000000001';

  if v_count <> 0 then
    raise exception 'FAIL: a cancelled (superseded) row was claimed';
  end if;

  raise notice 'PASS: superseded rows are never claimed';
end;
$$;

-- (d) A reminder dedupe key is unique: a repeated scan cannot insert twice.
insert into public.notification_outbox (dedupe_key, channel, recipient)
values ('a2_day_before_reminder:appointment-1:1766000000', 'whatsapp', '+919100000022');

do $$
begin
  begin
    insert into public.notification_outbox (dedupe_key, channel, recipient)
    values ('a2_day_before_reminder:appointment-1:1766000000', 'whatsapp', '+919100000022');
    raise exception 'FAIL: a duplicate reminder key was accepted';
  exception when unique_violation then
    raise notice 'PASS: reminder dedupe keys are unique';
  end;
end;
$$;

-- (e) A pending reminder can be superseded in place (the A4 cancel path).
do $$
declare
  v_status public.outbox_status;
begin
  update public.notification_outbox
  set status = 'cancelled', last_error = 'superseded_by_booking_change'
  where dedupe_key = 'a2_day_before_reminder:appointment-1:1766000000'
    and status = 'pending';

  select status into v_status
  from public.notification_outbox
  where dedupe_key = 'a2_day_before_reminder:appointment-1:1766000000';

  if v_status <> 'cancelled' then
    raise exception 'FAIL: a pending reminder was not superseded (status %)', v_status;
  end if;

  raise notice 'PASS: pending reminders can be superseded to cancelled';
end;
$$;

rollback;
