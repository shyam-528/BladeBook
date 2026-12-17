-- Phase 5 T3: reference rows for the booking lifecycle automations A1-A4.
--
-- The confirm/reschedule/cancel flows and the due scan enqueue
-- notification_outbox rows for these rules; the outbox worker sends them.
--   a1_booking_confirmation -> booking confirmed (or paid)
--   a2_day_before_reminder  -> 24 h before the start
--   a3_final_reminder       -> 2 h before the start
--   a4_booking_change       -> change notice to the customer
--   a4_barber_change        -> change notice to the barber/desk
--
-- The English bodies here are complete but provisional: the final approved
-- WhatsApp copy is delivered as a separate template text file (T5). They use
-- only the variables the enqueue code provides; rendering is all-or-nothing,
-- so a missing variable sends nothing.
--
-- Rules are enabled by default: A1-A4 are core booking messages from the SPEC
-- catalogue. The owner can switch each off and edit the timing from the
-- dashboard (docs/SPEC.md §2 rule 9); the scan and the worker both re-check
-- is_enabled. A2/A3 timing is negative minutes relative to the start.
--
-- `on conflict do nothing` keeps an existing, owner-edited row untouched.

insert into public.message_templates
  (code, name, channel, language, body, variables, is_active)
values
  ('a1_booking_confirmation', 'A1 booking confirmation', 'whatsapp', 'en',
   'Hi {{customer_name}}, your HoneyGlow booking is confirmed for {{appointment_time}} with {{staff_name}}. Services: {{services}} ({{amount}}). Manage or cancel: {{manage_url}} {{calendar_line}}',
   '["customer_name", "appointment_time", "staff_name", "services", "amount", "manage_url", "calendar_line"]'::jsonb,
   true),
  ('a2_day_before_reminder', 'A2 day-before reminder', 'whatsapp', 'en',
   'Hi {{customer_name}}, a reminder of your HoneyGlow appointment: {{appointment_time}} with {{staff_name}}. To confirm, reschedule or cancel open {{manage_url}}',
   '["customer_name", "appointment_time", "staff_name", "manage_url"]'::jsonb,
   true),
  ('a3_final_reminder', 'A3 final reminder', 'whatsapp', 'en',
   'Hi {{customer_name}}, your HoneyGlow appointment is in 2 hours: {{appointment_time}} with {{staff_name}}. Directions: {{map_url}}',
   '["customer_name", "appointment_time", "staff_name", "map_url"]'::jsonb,
   true),
  ('a4_booking_change', 'A4 change notice (customer)', 'whatsapp', 'en',
   'Hi {{customer_name}}, {{change_summary}} Manage it at {{manage_url}}',
   '["customer_name", "change_summary", "manage_url"]'::jsonb,
   true),
  ('a4_barber_change', 'A4 change notice (barber)', 'whatsapp', 'en',
   'Hi {{staff_name}}, {{change_summary}} Customer: {{customer_name}}.',
   '["staff_name", "change_summary", "customer_name"]'::jsonb,
   true)
on conflict (code, language) do nothing;

insert into public.automation_rules
  (code, name, description, trigger_event, channel, template_id,
   timing_offset_minutes, is_enabled)
select
  v.code,
  v.name,
  v.description,
  v.trigger_event,
  'whatsapp'::public.message_channel,
  t.id,
  v.timing_offset_minutes,
  true
from (values
  ('a1_booking_confirmation', 'A1 booking confirmation',
   'Send booking details, the calendar file and the manage link after confirmation.',
   'appointment.confirmed', 0),
  ('a2_day_before_reminder', 'A2 day-before reminder',
   'Remind the customer 24 hours before the start; skipped for late bookings.',
   'appointment.reminder_24h', -1440),
  ('a3_final_reminder', 'A3 final reminder',
   'Remind the customer 2 hours before the start with the time and map link.',
   'appointment.reminder_2h', -120),
  ('a4_booking_change', 'A4 change notice (customer)',
   'Tell the customer about a reschedule or cancel and replace the old reminders.',
   'appointment.changed', 0),
  ('a4_barber_change', 'A4 change notice (barber)',
   'Tell the barber/desk about a reschedule or cancel.',
   'appointment.changed', 0)
) as v (code, name, description, trigger_event, timing_offset_minutes)
join public.message_templates t on t.code = v.code and t.language = 'en'
on conflict (code) do nothing;
