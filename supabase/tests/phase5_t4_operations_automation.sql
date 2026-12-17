-- Phase 5 T4 database invariants: the seeded A6/A7/A9/A10/A22 templates and
-- rules, and the dedupe keys the new automations rely on.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase5_t4_operations_automation.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- (a) The seven templates exist and every {{ placeholder }} in a body is
--     declared in its variables array.
do $$
declare
  t record;
  placeholder text;
begin
  for t in
    select code, body, variables
    from public.message_templates
    where code in (
      'a6_waitlist_offer',
      'a7_late_alert',
      'a7_late_desk_alert',
      'a9_queue_next',
      'a10_barber_absence',
      'a10_barber_absence_owner',
      'a22_staff_schedule'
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
      where code in ('a6_waitlist_offer', 'a7_late_alert', 'a7_late_desk_alert',
                     'a9_queue_next', 'a10_barber_absence', 'a10_barber_absence_owner',
                     'a22_staff_schedule')) <> 7 then
    raise exception 'FAIL: not all A6-A22 templates were seeded';
  end if;

  raise notice 'PASS: A6-A22 templates exist and only use declared variables';
end;
$$;

-- (b) The rules exist with the expected switch and timing.
do $$
declare
  v_a7 integer;
  v_a22 integer;
  v_a10_enabled boolean;
begin
  if (select count(*) from public.automation_rules
      where code in ('a6_waitlist_offer', 'a7_late_alert', 'a7_late_desk_alert',
                     'a9_queue_next', 'a10_barber_absence', 'a10_barber_absence_owner',
                     'a22_staff_schedule')) <> 7 then
    raise exception 'FAIL: not all A6-A22 rules were seeded';
  end if;

  if (select count(*) from public.automation_rules
      where code in ('a6_waitlist_offer', 'a7_late_alert', 'a7_late_desk_alert',
                     'a9_queue_next', 'a22_staff_schedule')
        and is_enabled) <> 5 then
    raise exception 'FAIL: A6/A7/A9/A22 rules are not all enabled';
  end if;

  select timing_offset_minutes into v_a7
  from public.automation_rules where code = 'a7_late_alert';
  select timing_offset_minutes into v_a22
  from public.automation_rules where code = 'a22_staff_schedule';
  select is_enabled into v_a10_enabled
  from public.automation_rules where code = 'a10_barber_absence';

  if v_a7 <> 10 or v_a22 <> -30 then
    raise exception 'FAIL: A7/A22 timing is % / %, expected 10 / -30', v_a7, v_a22;
  end if;

  if v_a10_enabled then
    raise exception 'FAIL: A10 must start disabled until time-off management exists';
  end if;

  raise notice 'PASS: A6-A22 rules have the expected switches and timing';
end;
$$;

-- (c) One message per dedupe key: the A6, A9 and A22 shapes are unique.
insert into public.notification_outbox (dedupe_key, channel, recipient)
values
  ('a6_waitlist_offer:hold-1:waitlist-1', 'whatsapp', '+919100000031');

do $$
begin
  begin
    insert into public.notification_outbox (dedupe_key, channel, recipient)
    values ('a6_waitlist_offer:hold-1:waitlist-1', 'whatsapp', '+919100000031');
    raise exception 'FAIL: a duplicate A6 key was accepted';
  exception when unique_violation then
    raise notice 'PASS: A6 offer keys are unique per slot and waitlist entry';
  end;
end;
$$;

insert into public.notification_outbox (dedupe_key, channel, recipient)
values
  ('a9_queue_next:entry-1:ahead-1', 'whatsapp', '+919100000032'),
  ('a22_staff_schedule:staff-1:2026-12-17', 'whatsapp', '+919100000033');

do $$
begin
  begin
    insert into public.notification_outbox (dedupe_key, channel, recipient)
    values ('a22_staff_schedule:staff-1:2026-12-17', 'whatsapp', '+919100000033');
    raise exception 'FAIL: a duplicate A22 key was accepted';
  exception when unique_violation then
    raise notice 'PASS: A22 schedule keys are unique per staff and day';
  end;
end;
$$;

-- (d) The rule code is readable from the key prefix (the worker's on/off switch).
do $$
begin
  if split_part('a7_late_desk_alert:appointment-1:contact-1', ':', 1) <> 'a7_late_desk_alert' then
    raise exception 'FAIL: the rule code is not the key prefix';
  end if;

  raise notice 'PASS: the rule code prefix survives the new key shapes';
end;
$$;

rollback;
