-- Phase 5 T6 fix: template bodies that ended with a parameter, and A13 wording.
--
-- Meta rejects a template whose body ends with a variable ("dangling
-- parameters are not allowed"). Seven seeded bodies did: A1, A2, A3, A4
-- (customer), A7 (customer), A10 (owner) and A22. This appends a short closing
-- sentence after the final parameter, keeping the meaning and adding no new
-- facts. A13's "is {{refund_status}}" read "is failed" for a failed refund;
-- "has status {{refund_status}}" reads correctly for every status.
--
-- Only rows whose body is still the seeded text are updated, so an
-- owner-edited template is never overwritten (the same rule as the seeds'
-- `on conflict do nothing`). docs/MESSAGE-TEMPLATES.md lists the same bodies.

update public.message_templates
set body = $body$Hi {{customer_name}}, your HoneyGlow booking is confirmed for {{appointment_time}} with {{staff_name}}. Services: {{services}} ({{amount}}). Manage or cancel: {{manage_url}} {{calendar_line}} Thank you.$body$
where code = 'a1_booking_confirmation' and language = 'en'
  and body = $old$Hi {{customer_name}}, your HoneyGlow booking is confirmed for {{appointment_time}} with {{staff_name}}. Services: {{services}} ({{amount}}). Manage or cancel: {{manage_url}} {{calendar_line}}$old$;

update public.message_templates
set body = $body$Hi {{customer_name}}, a reminder of your HoneyGlow appointment: {{appointment_time}} with {{staff_name}}. To confirm, reschedule or cancel open {{manage_url}} Thank you.$body$
where code = 'a2_day_before_reminder' and language = 'en'
  and body = $old$Hi {{customer_name}}, a reminder of your HoneyGlow appointment: {{appointment_time}} with {{staff_name}}. To confirm, reschedule or cancel open {{manage_url}}$old$;

update public.message_templates
set body = $body$Hi {{customer_name}}, your HoneyGlow appointment is in 2 hours: {{appointment_time}} with {{staff_name}}. Directions: {{map_url}} See you soon.$body$
where code = 'a3_final_reminder' and language = 'en'
  and body = $old$Hi {{customer_name}}, your HoneyGlow appointment is in 2 hours: {{appointment_time}} with {{staff_name}}. Directions: {{map_url}}$old$;

update public.message_templates
set body = $body$Hi {{customer_name}}, {{change_summary}} Manage it at {{manage_url}} Thank you.$body$
where code = 'a4_booking_change' and language = 'en'
  and body = $old$Hi {{customer_name}}, {{change_summary}} Manage it at {{manage_url}}$old$;

update public.message_templates
set body = $body$Hi {{customer_name}}, your {{appointment_time}} appointment with {{staff_name}} has started. If you are on your way, call {{shop_phone}} so we keep your chair. To change it: {{manage_url}} Thank you.$body$
where code = 'a7_late_alert' and language = 'en'
  and body = $old$Hi {{customer_name}}, your {{appointment_time}} appointment with {{staff_name}} has started. If you are on your way, call {{shop_phone}} so we keep your chair. To change it: {{manage_url}}$old$;

update public.message_templates
set body = $body$Barber absence: {{staff_name}} is away {{absence_period}}. {{affected_count}} appointment(s) affected. Needs your attention: {{unresolved_lines}} Please follow up with the affected customers.$body$
where code = 'a10_barber_absence_owner' and language = 'en'
  and body = $old$Barber absence: {{staff_name}} is away {{absence_period}}. {{affected_count}} appointment(s) affected. Needs your attention: {{unresolved_lines}}$old$;

update public.message_templates
set body = $body$Hi {{staff_name}}, your {{schedule_date}} schedule ({{appointment_count}} appointment(s)): {{schedule_lines}} Have a great day.$body$
where code = 'a22_staff_schedule' and language = 'en'
  and body = $old$Hi {{staff_name}}, your {{schedule_date}} schedule ({{appointment_count}} appointment(s)): {{schedule_lines}}$old$;

-- A13 grammar: "is failed" -> "has status failed" (the status is a label, not
-- a state of being).
update public.message_templates
set body = $body$Hi {{customer_name}}, your refund of {{amount}} for the booking on {{appointment_time}} has status {{refund_status}}. Refund reference: {{refund_id}}.$body$
where code = 'a13_refund' and language = 'en'
  and body = $old$Hi {{customer_name}}, your refund of {{amount}} for the booking on {{appointment_time}} is {{refund_status}}. Refund reference: {{refund_id}}.$old$;
