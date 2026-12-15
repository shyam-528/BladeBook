-- Phase 4 T3: reference rows for the payment/receipt (A12) and refund (A13)
-- automations.
--
-- The Razorpay webhook enqueues notification_outbox rows after a verified
-- settlement or refund; Phase 5's worker sends them. These are the rules and
-- templates it looks up by code:
--   a12_payment_receipt -> "your payment was received" (with the receipt)
--   a13_refund          -> "your refund was processed"
--
-- Rules start disabled: the owner enables and edits them from the dashboard
-- (docs/SPEC.md §2 rule 9). `on conflict (code) do nothing` keeps an existing,
-- owner-edited row untouched. Template bodies are message-catalogue content
-- with variables, not shop claims.

insert into public.message_templates
  (code, name, channel, language, body, variables, is_active)
values
  ('a12_payment_receipt', 'A12 payment and receipt', 'whatsapp', 'en',
   'Hi {{customer_name}}, we received your payment of {{amount}} for your booking on {{appointment_time}}. Payment reference: {{payment_id}}.',
   '["customer_name", "amount", "appointment_time", "payment_id"]'::jsonb, true),
  ('a13_refund', 'A13 refund', 'whatsapp', 'en',
   'Hi {{customer_name}}, your refund of {{amount}} for the booking on {{appointment_time}} is {{refund_status}}. Refund reference: {{refund_id}}.',
   '["customer_name", "amount", "appointment_time", "refund_status", "refund_id"]'::jsonb, true)
on conflict (code) do nothing;

insert into public.automation_rules
  (code, name, description, trigger_event, channel, template_id, timing_offset_minutes, is_enabled)
select
  v.code,
  v.name,
  v.description,
  v.trigger_event,
  'whatsapp'::public.message_channel,
  t.id,
  0,
  false
from (values
  ('a12_payment_receipt', 'A12 payment and receipt',
   'Send a receipt after a signature-verified payment.',
   'payment.captured'),
  ('a13_refund', 'A13 refund',
   'Tell the customer when a refund is processed or fails.',
   'refund.processed')
) as v (code, name, description, trigger_event)
join public.message_templates t on t.code = v.code
on conflict (code) do nothing;
