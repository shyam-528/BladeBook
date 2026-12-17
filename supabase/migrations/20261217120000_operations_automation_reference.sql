-- Phase 5 T4: reference rows for the front-desk and operations automations
-- A6, A7, A9, A10 and A22.
--
-- The queue and scan services enqueue notification_outbox rows for these
-- rules; the outbox worker sends them.
--   a6_waitlist_offer          -> freed slot offered to the next waitlist entry
--   a7_late_alert              -> polite late note to the customer
--   a7_late_desk_alert         -> late-arrival alert to the desk/owner
--   a9_queue_next              -> "you are next" to the walk-in
--   a10_barber_absence         -> offer to each affected customer
--   a10_barber_absence_owner   -> absence summary to the owner/desk
--   a22_staff_schedule         -> each barber's appointments for the day
--
-- The English bodies are provisional: the final approved WhatsApp copy is
-- delivered as a separate template text file (T5). They use only the variables
-- the enqueue code provides; rendering is all-or-nothing, so a missing
-- variable sends nothing.
--
-- Rules: A6/A7/A9/A22 are enabled (core front-desk messages). A10 starts
-- disabled: there is no time-off management UI yet, so the owner enables it
-- when absences are actually recorded (docs/SPEC.md §2 rule 9). Timing is
-- relative to the appointment start: +10 for A7, -30 for A22, 0 otherwise.
--
-- `on conflict do nothing` keeps an existing, owner-edited row untouched.

insert into public.message_templates
  (code, name, channel, language, body, variables, is_active)
values
  ('a6_waitlist_offer', 'A6 waitlist offer', 'whatsapp', 'en',
   'Hi {{customer_name}}, a chair opened at {{offer_time}}. We are holding it for you until {{claim_deadline}} ({{claim_minutes}} minutes). To claim it, use your waitlist claim link or call {{shop_phone}}.',
   '["customer_name", "offer_time", "claim_deadline", "claim_minutes", "shop_phone"]'::jsonb,
   true),
  ('a7_late_alert', 'A7 late alert (customer)', 'whatsapp', 'en',
   'Hi {{customer_name}}, your {{appointment_time}} appointment with {{staff_name}} has started. If you are on your way, call {{shop_phone}} so we keep your chair. To change it: {{manage_url}}',
   '["customer_name", "appointment_time", "staff_name", "shop_phone", "manage_url"]'::jsonb,
   true),
  ('a7_late_desk_alert', 'A7 late alert (desk)', 'whatsapp', 'en',
   'Late arrival: {{customer_name}} has not checked in for {{appointment_time}} with {{staff_name}} ({{minutes_late}} min past the start). Decide no-show or call the customer from Today.',
   '["customer_name", "appointment_time", "staff_name", "minutes_late"]'::jsonb,
   true),
  ('a9_queue_next', 'A9 queue next', 'whatsapp', 'en',
   'Hi {{customer_name}}, you are next in line at HoneyGlow (ticket {{ticket}}). Please come to the counter.',
   '["customer_name", "ticket"]'::jsonb,
   true),
  ('a10_barber_absence', 'A10 barber absence (customer)', 'whatsapp', 'en',
   'Hi {{customer_name}}, {{staff_name}} is unavailable for your {{appointment_time}} appointment. We can move you to another barber or time: {{manage_url}} or call {{shop_phone}}.',
   '["customer_name", "staff_name", "appointment_time", "manage_url", "shop_phone"]'::jsonb,
   true),
  ('a10_barber_absence_owner', 'A10 barber absence (owner)', 'whatsapp', 'en',
   'Barber absence: {{staff_name}} is away {{absence_period}}. {{affected_count}} appointment(s) affected. Needs your attention: {{unresolved_lines}}',
   '["staff_name", "absence_period", "affected_count", "unresolved_lines"]'::jsonb,
   true),
  ('a22_staff_schedule', 'A22 staff schedule', 'whatsapp', 'en',
   'Hi {{staff_name}}, your {{schedule_date}} schedule ({{appointment_count}} appointment(s)): {{schedule_lines}}',
   '["staff_name", "schedule_date", "appointment_count", "schedule_lines"]'::jsonb,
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
  v.is_enabled
from (values
  ('a6_waitlist_offer', 'A6 waitlist fill',
   'Offer a freed slot to the next waitlist entry with a 15-minute claim window.',
   'waitlist.slot_freed', 0, true),
  ('a7_late_alert', 'A7 late alert (customer)',
   'Politely check on a customer 10 minutes past the start with no check-in.',
   'appointment.late', 10, true),
  ('a7_late_desk_alert', 'A7 late alert (desk)',
   'Alert the desk/owner so staff can decide no-show.',
   'appointment.late', 10, true),
  ('a9_queue_next', 'A9 queue update',
   'Tell a walk-in they are next when exactly one person is ahead.',
   'queue.position_changed', 0, true),
  ('a10_barber_absence', 'A10 barber absence (customer)',
   'Offer another barber or time to every affected customer when time off is added.',
   'time_off.created', 0, false),
  ('a10_barber_absence_owner', 'A10 barber absence (owner)',
   'Summarise affected appointments and list the ones nobody could reach.',
   'time_off.created', 0, false),
  ('a22_staff_schedule', 'A22 staff schedule',
   'Send each barber their appointments for the day 30 minutes before opening.',
   'schedule.before_opening', -30, true)
) as v (code, name, description, trigger_event, timing_offset_minutes, is_enabled)
join public.message_templates t on t.code = v.code and t.language = 'en'
on conflict (code) do nothing;
