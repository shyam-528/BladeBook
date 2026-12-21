-- Pre-Phase-6 hardening: transactional booking mutations + outbox writes.
--
-- docs/SPEC.md section 8 ("Write the event and its outbox row in one database
-- transaction") was previously approximated from the application server: the
-- appointment write and the A1/A4 outbox writes were separate requests, so a
-- crash in between could confirm/cancel/reschedule a booking without its
-- message. These functions make each normal booking mutation and its outbox
-- writes commit or roll back together, in a single Postgres transaction:
--
--   confirm_booking_with_confirmation      held -> confirmed     + A1 row
--   cancel_booking_with_change_notices     confirmed -> cancelled,
--                                          pending A2/A3 superseded + A4 rows
--   reschedule_booking_with_change_notices confirmed row moved,
--                                          pending A2/A3 superseded + A4 rows
--
-- The application server still decides everything it decided before (OTP,
-- payment/hold checks, availability, free-window rules) and passes the
-- outcome in; the functions re-check the status guard under a row lock and
-- rely on the existing status-flow trigger and the no_double_booking
-- exclusion constraint, which stay in force. Visibility/URLs the database
-- cannot know (the site origin behind manage/calendar links) and the shop
-- time zone are passed in as parameters.
--
-- Rule/template resolution mirrors lib/server/automation-message.ts
-- (resolveRuleMessage): the rule row must exist (a missing rule raises and
-- the whole mutation rolls back - the enqueue side previously recorded this
-- as a best-effort failure after the booking had already moved), its channel
-- defaults to whatsapp, and a null rule template falls back to the active
-- English template by code (still null when none exists; the worker then
-- dead-letters the row visibly). A disabled rule still enqueues: the worker
-- applies the owner's switch just before sending, as before. The barber A4
-- row keeps its existing contact routing (whatsapp to the barber's mobile,
-- else email) and is skipped - not failed - when the barber has no contact
-- address at all.
--
-- No new tables, so no new row-level security policies: the functions are
-- SECURITY INVOKER (called with the service role, which the server already
-- uses for these writes and which bypasses RLS), execute is revoked from
-- PUBLIC/anon/authenticated and granted to service_role only, and every
-- object is schema-qualified with search_path = ''.
--
-- list_confirmed_appointments_missing_a1 backs the healing sweep in
-- lib/server/automation-scan.ts: confirmed/checked-in appointments with no
-- A1 outbox row in any state, oldest start first, batched.

-- ---------------------------------------------------------------------------
-- Private helpers (service_role only, like the functions that call them)
-- ---------------------------------------------------------------------------

-- Mirrors scrubOutboxPayload (lib/automation/payload-scrub.ts): calendar_line
-- becomes empty, values under token-named keys are redacted (empty/null kept),
-- and token= query values in strings are redacted, recursively.
create or replace function private.scrub_outbox_payload(p_payload jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_item record;
  v_result jsonb;
begin
  if p_payload is null then
    return null;
  end if;

  if jsonb_typeof(p_payload) = 'array' then
    select coalesce(jsonb_agg(private.scrub_outbox_payload(elem)), '[]'::jsonb)
    into v_result
    from jsonb_array_elements(p_payload) as elem;
    return v_result;
  end if;

  if jsonb_typeof(p_payload) = 'string' then
    return to_jsonb(
      regexp_replace(p_payload #>> '{}', '([?&]token=)[^&\s"'']+', '\1[redacted]', 'gi')
    );
  end if;

  if jsonb_typeof(p_payload) <> 'object' then
    return p_payload;
  end if;

  v_result := '{}'::jsonb;

  for v_item in select e.key, e.value from jsonb_each(p_payload) as e loop
    if v_item.key = 'calendar_line' then
      v_result := v_result || jsonb_build_object(v_item.key, '');
    elsif v_item.key ~* 'token' then
      if v_item.value = 'null'::jsonb or v_item.value = '""'::jsonb then
        v_result := v_result || jsonb_build_object(v_item.key, v_item.value);
      else
        v_result := v_result || jsonb_build_object(v_item.key, '[redacted]');
      end if;
    else
      v_result := v_result || jsonb_build_object(v_item.key, private.scrub_outbox_payload(v_item.value));
    end if;
  end loop;

  return v_result;
end;
$$;

-- Mirrors formatInstant (lib/server/automation-message.ts): "Wed 10 Dec at
-- 10:30 AM" in the shop time zone.
create or replace function private.format_booking_instant(p_ts timestamptz, p_tz text)
returns text
language sql
stable
set search_path = ''
as $$
  select
    to_char(t.local_ts, 'Dy') || ' '
    || ltrim(to_char(t.local_ts, 'DD'), '0') || ' '
    || to_char(t.local_ts, 'Mon') || ' at '
    || ltrim(to_char(t.local_ts, 'HH12'), '0') || ':'
    || to_char(t.local_ts, 'MI') || ' '
    || to_char(t.local_ts, 'AM')
  from (
    select (p_ts at time zone coalesce(nullif(btrim(p_tz), ''), 'Asia/Kolkata')) as local_ts
  ) as t
$$;

-- The rule's template/channel, or a raise (which rolls the caller back).
create or replace function private.resolve_rule_message(p_code text)
returns table (template_id uuid, channel public.message_channel)
language plpgsql
set search_path = ''
as $$
declare
  v_template_id uuid;
  v_channel public.message_channel;
begin
  select r.template_id, r.channel
  into v_template_id, v_channel
  from public.automation_rules r
  where r.code = p_code;

  if not found then
    raise exception 'automation rule missing: %', p_code using errcode = 'P0001';
  end if;

  if v_template_id is null then
    select t.id
    into v_template_id
    from public.message_templates t
    where t.code = p_code and t.is_active and t.language = 'en';
  end if;

  return query select v_template_id, coalesce(v_channel, 'whatsapp'::public.message_channel);
end;
$$;

-- A4 for one booking change: supersede the pending A2/A3 reminders for the
-- new start, then queue the customer and barber notices. Called inside the
-- caller's transaction; any raise rolls the booking change back too.
create or replace function private.queue_booking_change_notices(
  p_appointment_id uuid,
  p_customer_id uuid,
  p_staff_id uuid,
  p_previous_starts_at timestamptz,
  p_current_starts_at timestamptz,
  p_change text,
  p_now timestamptz,
  p_manage_url text,
  p_time_zone text
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_customer public.customers%rowtype;
  v_staff public.staff%rowtype;
  v_staff_name text;
  v_template_id uuid;
  v_channel public.message_channel;
  v_change_part text;
  v_previous_text text;
  v_current_text text;
  v_customer_summary text;
  v_barber_summary text;
  v_barber_mobile text;
  v_barber_email text;
  v_barber_channel public.message_channel;
  v_barber_recipient text;
begin
  -- The old reminders name the old start; they must never send now.
  update public.notification_outbox o
  set status = 'cancelled',
      last_error = 'superseded_by_booking_change',
      payload = private.scrub_outbox_payload(o.payload)
  where o.appointment_id = p_appointment_id
    and o.status = 'pending'
    and (
      starts_with(o.dedupe_key, 'a2_day_before_reminder:')
      or starts_with(o.dedupe_key, 'a3_final_reminder:')
    );

  select * into v_customer from public.customers c where c.id = p_customer_id;
  if not found then
    raise exception 'customer not found: %', p_customer_id using errcode = 'P0001';
  end if;

  if btrim(v_customer.mobile) = '' then
    raise exception 'customer % has no mobile number', p_customer_id using errcode = 'P0001';
  end if;

  select s.display_name into v_staff_name from public.staff s where s.id = p_staff_id;

  if p_change = 'cancelled' then
    v_change_part := 'cancelled';
  else
    v_change_part := 'rescheduled:' || floor(extract(epoch from p_current_starts_at))::bigint::text;
  end if;

  v_previous_text := private.format_booking_instant(p_previous_starts_at, p_time_zone);
  v_current_text := private.format_booking_instant(p_current_starts_at, p_time_zone);

  if p_change = 'rescheduled' then
    v_customer_summary := 'your HoneyGlow booking moved from ' || v_previous_text
      || ' to ' || v_current_text
      || case when v_staff_name is null then '' else ' with ' || v_staff_name end || '.';
  else
    v_customer_summary := 'your HoneyGlow booking on ' || v_previous_text || ' was cancelled.';
  end if;

  select rm.template_id, rm.channel
  into v_template_id, v_channel
  from private.resolve_rule_message('a4_booking_change') rm;

  insert into public.notification_outbox
    (dedupe_key, customer_id, appointment_id, template_id, channel, recipient, payload, scheduled_at)
  values
    (
      'a4_booking_change:' || p_appointment_id::text || ':' || v_change_part,
      v_customer.id,
      p_appointment_id,
      v_template_id,
      v_channel,
      v_customer.mobile,
      jsonb_build_object(
        'appointmentId', p_appointment_id,
        'startsAt', p_current_starts_at,
        'previousStartsAt', p_previous_starts_at,
        'changeType', p_change,
        'change_summary', v_customer_summary,
        'staff_name', coalesce(v_staff_name, 'our team'),
        'manage_url', p_manage_url
      ),
      p_now
    )
  on conflict (dedupe_key) do nothing;

  -- Barber/desk notice. The barber rule must exist (as in the enqueue code),
  -- but a barber with no reachable address is skipped without failing.
  select * into v_staff from public.staff s where s.id = p_staff_id;
  if not found then
    raise exception 'staff not found: %', p_staff_id using errcode = 'P0001';
  end if;

  select rm.template_id, rm.channel
  into v_template_id, v_channel
  from private.resolve_rule_message('a4_barber_change') rm;

  v_barber_mobile := btrim(coalesce(v_staff.mobile, ''));
  v_barber_email := btrim(coalesce(v_staff.email, ''));

  if v_barber_mobile = '' and v_barber_email = '' then
    return;
  end if;

  if v_barber_mobile <> '' then
    v_barber_channel := 'whatsapp'::public.message_channel;
    v_barber_recipient := v_barber_mobile;
  else
    v_barber_channel := 'email'::public.message_channel;
    v_barber_recipient := v_barber_email;
  end if;

  if p_change = 'rescheduled' then
    v_barber_summary := v_customer.full_name || '''s booking moved from '
      || v_previous_text || ' to ' || v_current_text || '.';
  else
    v_barber_summary := v_customer.full_name || '''s booking on '
      || v_previous_text || ' was cancelled.';
  end if;

  insert into public.notification_outbox
    (dedupe_key, customer_id, appointment_id, template_id, channel, recipient, payload, scheduled_at)
  values
    (
      'a4_barber_change:' || p_appointment_id::text || ':' || v_change_part,
      null,
      p_appointment_id,
      v_template_id,
      v_barber_channel,
      v_barber_recipient,
      jsonb_build_object(
        'appointmentId', p_appointment_id,
        'startsAt', p_current_starts_at,
        'previousStartsAt', p_previous_starts_at,
        'changeType', p_change,
        'change_summary', v_barber_summary,
        'staff_name', v_staff.display_name,
        'customer_name', v_customer.full_name
      ),
      p_now
    )
  on conflict (dedupe_key) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- Booking transactions (service_role only)
-- ---------------------------------------------------------------------------

-- held -> confirmed and the A1 confirmation row, atomically. Returns true when
-- this call confirmed the booking; false when the row is gone, no longer held,
-- or the hold has expired by p_now (the caller re-reads and answers as it did
-- before: winner retry, hold-expired alternatives, or not-confirmable).
create or replace function public.confirm_booking_with_confirmation(
  p_appointment_id uuid,
  p_customer_id uuid,
  p_now timestamptz,
  p_manage_url text,
  p_calendar_line text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_appt public.appointments%rowtype;
  v_customer public.customers%rowtype;
  v_staff_name text;
  v_services text;
  v_template_id uuid;
  v_channel public.message_channel;
begin
  select * into v_appt
  from public.appointments a
  where a.id = p_appointment_id
  for update;

  if not found then
    return false;
  end if;

  if v_appt.status <> 'held'
     or v_appt.hold_expires_at is null
     or v_appt.hold_expires_at <= p_now then
    return false;
  end if;

  select * into v_customer from public.customers c where c.id = p_customer_id;
  if not found then
    raise exception 'customer not found: %', p_customer_id using errcode = 'P0001';
  end if;

  if btrim(v_customer.mobile) = '' then
    raise exception 'customer % has no mobile number', p_customer_id using errcode = 'P0001';
  end if;

  update public.appointments a
  set status = 'confirmed',
      customer_id = p_customer_id,
      hold_expires_at = null
  where a.id = p_appointment_id
    and a.status = 'held'
    and a.hold_expires_at > p_now;

  if not found then
    return false;
  end if;

  select rm.template_id, rm.channel
  into v_template_id, v_channel
  from private.resolve_rule_message('a1_booking_confirmation') rm;

  select s.display_name into v_staff_name from public.staff s where s.id = v_appt.staff_id;

  select coalesce(
    (select string_agg(svc.service_name, ' + ' order by svc.created_at, svc.id)
     from public.appointment_services svc
     where svc.appointment_id = v_appt.id),
    'Barber services'
  ) into v_services;

  insert into public.notification_outbox
    (dedupe_key, customer_id, appointment_id, template_id, channel, recipient, payload, scheduled_at)
  values
    (
      'a1_booking_confirmation:' || p_appointment_id::text,
      v_customer.id,
      p_appointment_id,
      v_template_id,
      v_channel,
      v_customer.mobile,
      jsonb_build_object(
        'appointmentId', p_appointment_id,
        'startsAt', v_appt.starts_at,
        'staff_name', coalesce(v_staff_name, 'our team'),
        'services', v_services,
        'amountPaise', v_appt.price_paise,
        'manage_url', p_manage_url,
        'calendar_line', coalesce(p_calendar_line, '')
      ),
      p_now
    )
  on conflict (dedupe_key) do nothing;

  return true;
end;
$$;

comment on function public.confirm_booking_with_confirmation(uuid, uuid, timestamptz, text, text) is
  'held -> confirmed plus the A1 outbox row in one transaction; service_role only';

-- confirmed -> cancelled, pending A2/A3 superseded, A4 rows queued, atomically.
-- Returns true when this call cancelled the booking; false when the row is
-- gone or no longer confirmed (the caller re-reads: a winner cancel is a
-- success replayed through the dedupe-safe notice path, anything else is not).
create or replace function public.cancel_booking_with_change_notices(
  p_appointment_id uuid,
  p_now timestamptz,
  p_cancel_reason text,
  p_manage_url text,
  p_time_zone text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_appt public.appointments%rowtype;
begin
  select * into v_appt
  from public.appointments a
  where a.id = p_appointment_id
  for update;

  if not found then
    return false;
  end if;

  if v_appt.status <> 'confirmed' then
    return false;
  end if;

  update public.appointments a
  set status = 'cancelled',
      cancelled_at = p_now,
      cancel_reason = p_cancel_reason
  where a.id = p_appointment_id
    and a.status = 'confirmed';

  if not found then
    return false;
  end if;

  perform private.queue_booking_change_notices(
    v_appt.id,
    v_appt.customer_id,
    v_appt.staff_id,
    v_appt.starts_at,
    v_appt.starts_at,
    'cancelled',
    p_now,
    p_manage_url,
    p_time_zone
  );

  return true;
end;
$$;

comment on function public.cancel_booking_with_change_notices(uuid, timestamptz, text, text, text) is
  'confirmed -> cancelled plus superseded reminders and A4 outbox rows in one transaction; service_role only';

-- Confirmed row moved, pending A2/A3 superseded, A4 rows queued, atomically.
-- Returns 'ok' when this call moved the booking, 'not_found' when the row is
-- gone or no longer confirmed. An overlap raises exclusion_violation (23P01)
-- from no_double_booking and changes nothing, exactly as the plain update did.
create or replace function public.reschedule_booking_with_change_notices(
  p_appointment_id uuid,
  p_now timestamptz,
  p_starts_at timestamptz,
  p_blocked_until timestamptz,
  p_staff_id uuid,
  p_duration_minutes integer,
  p_price_paise integer,
  p_manage_url text,
  p_time_zone text
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_appt public.appointments%rowtype;
begin
  select * into v_appt
  from public.appointments a
  where a.id = p_appointment_id
  for update;

  if not found then
    return 'not_found';
  end if;

  if v_appt.status <> 'confirmed' then
    return 'not_found';
  end if;

  update public.appointments a
  set starts_at = p_starts_at,
      blocked_until = p_blocked_until,
      staff_id = p_staff_id,
      duration_minutes = p_duration_minutes,
      price_paise = p_price_paise
  where a.id = p_appointment_id
    and a.status = 'confirmed';

  if not found then
    return 'not_found';
  end if;

  perform private.queue_booking_change_notices(
    v_appt.id,
    v_appt.customer_id,
    p_staff_id,
    v_appt.starts_at,
    p_starts_at,
    'rescheduled',
    p_now,
    p_manage_url,
    p_time_zone
  );

  return 'ok';
end;
$$;

comment on function public.reschedule_booking_with_change_notices(uuid, timestamptz, timestamptz, timestamptz, uuid, integer, integer, text, text) is
  'Confirmed appointment moved plus superseded reminders and A4 outbox rows in one transaction; service_role only';

-- Healing-sweep candidates: confirmed/checked-in appointments with no A1 row
-- in any state. An existing row (even cancelled or dead-lettered) excludes
-- the appointment: the sweep must never resurrect or duplicate a message.
create or replace function public.list_confirmed_appointments_missing_a1(
  p_statuses text[],
  p_limit integer
)
returns table (
  id uuid,
  customer_id uuid,
  staff_id uuid,
  status public.appointment_status,
  starts_at timestamptz,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.id, a.customer_id, a.staff_id, a.status, a.starts_at, a.created_at
  from public.appointments a
  where a.status::text = any (p_statuses)
    and not exists (
      select 1
      from public.notification_outbox o
      where o.appointment_id = a.id
        and o.dedupe_key = 'a1_booking_confirmation:' || a.id::text
    )
  order by a.starts_at, a.id
  limit least(greatest(p_limit, 0), 100)
$$;

comment on function public.list_confirmed_appointments_missing_a1(text[], integer) is
  'Confirmed/checked-in appointments with no A1 outbox row, oldest first, for the healing sweep; service_role only';

-- ---------------------------------------------------------------------------
-- Grants: service_role only (the server's booking/automation writes already
-- run on it); anon and authenticated get nothing, through the helpers either.
-- ---------------------------------------------------------------------------

revoke all on function public.confirm_booking_with_confirmation(uuid, uuid, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.cancel_booking_with_change_notices(uuid, timestamptz, text, text, text) from public, anon, authenticated;
revoke all on function public.reschedule_booking_with_change_notices(uuid, timestamptz, timestamptz, timestamptz, uuid, integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.list_confirmed_appointments_missing_a1(text[], integer) from public, anon, authenticated;
revoke all on function private.scrub_outbox_payload(jsonb) from public, anon, authenticated;
revoke all on function private.format_booking_instant(timestamptz, text) from public, anon, authenticated;
revoke all on function private.resolve_rule_message(text) from public, anon, authenticated;
revoke all on function private.queue_booking_change_notices(uuid, uuid, uuid, timestamptz, timestamptz, text, timestamptz, text, text) from public, anon, authenticated;

grant execute on function public.confirm_booking_with_confirmation(uuid, uuid, timestamptz, text, text) to service_role;
grant execute on function public.cancel_booking_with_change_notices(uuid, timestamptz, text, text, text) to service_role;
grant execute on function public.reschedule_booking_with_change_notices(uuid, timestamptz, timestamptz, timestamptz, uuid, integer, integer, text, text) to service_role;
grant execute on function public.list_confirmed_appointments_missing_a1(text[], integer) to service_role;
grant execute on function private.scrub_outbox_payload(jsonb) to service_role;
grant execute on function private.format_booking_instant(timestamptz, text) to service_role;
grant execute on function private.resolve_rule_message(text) to service_role;
grant execute on function private.queue_booking_change_notices(uuid, uuid, uuid, timestamptz, timestamptz, text, timestamptz, text, text) to service_role;
