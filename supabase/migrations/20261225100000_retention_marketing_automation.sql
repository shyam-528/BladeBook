-- Phase 7 T3: retention and marketing automations A15-A19.
--
--   A15 thank-you and review  2 h after completion, private feedback link plus
--                             the SAME Google review link for everyone
--   A16 complaint alert       owner/desk alert on a low private rating
--   A17 rebooking nudge       21 days after the last visit, nothing booked
--   A18 win-back              60 days inactive, offer with an expiry date
--   A19 festival greeting     on the configured festival date, opted-in only
--
-- Every customer-facing message here is marketing (SPEC §7 cost table and
-- docs/MESSAGE-TEMPLATES.md): the enqueue services set message_kind =
-- 'marketing', so the worker applies the separate marketing opt-in, quiet
-- hours and the monthly cap, and a WhatsApp STOP blocks it. A16 is an
-- owner/desk utility alert.
--
-- ## OWNER INPUT NEEDED
--
-- The settings seeded below are deliberately empty. Nothing is invented:
--   google_review_url    the shop's Google review link; empty leaves the
--                        review line out of A15 (the private link still goes)
--   win_back_coupon_code A18's coupon; empty sends the win-back without a
--                        discount, just the invitation and its expiry date
--   win_back_offer_days  how long the A18 invitation stays open
--   festival_greeting    {"date","name","coupon_code"}; an empty date means
--                        A19 sends nothing, and an empty coupon is a greeting
--                        without a coupon
--
-- ## Birthday
--
-- `customers` has no birthday column and DPDP minimal-data rules say not to
-- collect one without a reason, so A19 is festival-only for now (reported as
-- an open question). Adding it later is a column plus a preferences field.
--
-- ## Feedback token
--
-- A15 carries a private feedback link with a random token. Only its SHA-256
-- digest is stored (appointments.feedback_token_hash), like the manage token:
-- a leaked database row cannot be replayed. The raw token travels in the
-- outbox payload until the worker finishes, then the terminal-state scrub
-- redacts the feedback URL.

-- ---------------------------------------------------------------------------
-- 1. Feedback token digest on the appointment
-- ---------------------------------------------------------------------------

alter table public.appointments add column feedback_token_hash text;

-- One token per appointment; partial so the many null rows do not collide.
create unique index appointments_feedback_token_hash_key
  on public.appointments (feedback_token_hash)
  where feedback_token_hash is not null;

comment on column public.appointments.feedback_token_hash is
  'SHA-256 hex digest of the private feedback token in A15. The raw token is only in the sent message, never stored.';

-- The customer/barber update guard (latest version: 20261211100000) lists
-- every protected column explicitly. Recreated verbatim with the new column
-- added to both comparisons, so neither a customer nor a barber can rewrite a
-- feedback link.
create or replace function public.guard_appointment_customer_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if private.current_staff_id() is not null then
    -- Owner and receptionist manage appointments (row access is still RLS).
    if private.is_owner() or private.is_receptionist() then
      if new.status = 'cancelled' and old.status <> 'cancelled' and new.cancelled_at is null then
        new.cancelled_at := now();
      end if;
      return new;
    end if;

    -- Barber: own schedule and status only (SPEC section 10). Never money,
    -- customer, staff, time or token fields; status transitions are still
    -- checked by validate_appointment_status.
    if new.customer_id is distinct from old.customer_id
       or new.staff_id is distinct from old.staff_id
       or new.starts_at is distinct from old.starts_at
       or new.blocked_until is distinct from old.blocked_until
       or new.duration_minutes is distinct from old.duration_minutes
       or new.price_paise is distinct from old.price_paise
       or new.source is distinct from old.source
       or new.hold_expires_at is distinct from old.hold_expires_at
       or new.manage_token_hash is distinct from old.manage_token_hash
       or new.feedback_token_hash is distinct from old.feedback_token_hash
       or new.notes is distinct from old.notes
       or new.cancelled_at is distinct from old.cancelled_at
       or new.created_at is distinct from old.created_at then
      raise exception 'barbers may only update appointment status and progress';
    end if;

    if new.cancel_reason is distinct from old.cancel_reason and new.status <> 'cancelled' then
      raise exception 'cancel_reason may only be set when cancelling';
    end if;

    if new.status = 'cancelled' and old.status <> 'cancelled' then
      new.cancelled_at := now();
    end if;

    return new;
  end if;

  if private.current_customer_id() is null then
    return new;
  end if;

  -- Customer: may only cancel. notes, manage_token_hash, feedback_token_hash,
  -- cancelled_at and every money/customer/time/progress field are compared.
  if new.customer_id is distinct from old.customer_id
     or new.staff_id is distinct from old.staff_id
     or new.starts_at is distinct from old.starts_at
     or new.blocked_until is distinct from old.blocked_until
     or new.duration_minutes is distinct from old.duration_minutes
     or new.price_paise is distinct from old.price_paise
     or new.source is distinct from old.source
     or new.hold_expires_at is distinct from old.hold_expires_at
     or new.manage_token_hash is distinct from old.manage_token_hash
     or new.feedback_token_hash is distinct from old.feedback_token_hash
     or new.notes is distinct from old.notes
     or new.checked_in_at is distinct from old.checked_in_at
     or new.started_at is distinct from old.started_at
     or new.completed_at is distinct from old.completed_at
     or new.cancelled_at is distinct from old.cancelled_at then
    raise exception 'customers may only cancel their own appointment';
  end if;

  if new.status is distinct from old.status and new.status <> 'cancelled' then
    raise exception 'customers may only cancel their own appointment';
  end if;

  if new.cancel_reason is distinct from old.cancel_reason and new.status <> 'cancelled' then
    raise exception 'cancel_reason may only be set when cancelling';
  end if;

  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.cancelled_at := now();
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Owner configuration (empty on purpose: OWNER INPUT NEEDED)
-- ---------------------------------------------------------------------------

insert into public.settings (key, value, description)
values
  ('google_review_url', '""'::jsonb,
   'OWNER INPUT NEEDED: the shop Google review link (same link for every customer, never filtered by rating). Empty leaves the review line out; it is never invented.'),
  ('win_back_coupon_code', '""'::jsonb,
   'OWNER INPUT NEEDED: coupon code for the A18 win-back. Empty sends the invitation without a discount.'),
  ('win_back_offer_days', '14'::jsonb,
   'How long the A18 win-back invitation stays open when the coupon has no expiry, in days.'),
  ('festival_greeting', '{"date": "", "name": "", "coupon_code": ""}'::jsonb,
   'OWNER INPUT NEEDED: A19 festival date (YYYY-MM-DD), greeting name and coupon code. An empty date sends nothing.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Candidate queries
--
-- Each one anti-joins the outbox on the message key, so a customer or visit
-- that was already queued drops out and a repeated scan makes progress instead
-- of rescanning the same page. `p_now` is an input, so the windows are
-- testable with a fake clock; the limits are clamped like the other scans.
-- ---------------------------------------------------------------------------

-- A15: completed visits whose 2 h window is due and that have no A15 row yet.
create or replace function public.list_completed_appointments_missing_a15(
  p_from timestamptz,
  p_to timestamptz,
  p_limit integer
)
returns table (
  id uuid,
  customer_id uuid,
  completed_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.id, a.customer_id, a.completed_at
  from public.appointments a
  where a.status = 'completed'
    and a.completed_at is not null
    and a.completed_at >= p_from
    and a.completed_at <= p_to
    and not exists (
      select 1
      from public.notification_outbox o
      where o.dedupe_key = 'a15_thank_you_review:' || a.id::text
    )
  order by a.completed_at, a.id
  limit least(greatest(p_limit, 0), 100)
$$;

comment on function public.list_completed_appointments_missing_a15(timestamptz, timestamptz, integer) is
  'Completed visits in the A15 window with no thank-you message yet; service_role only';

-- A17/A18: customers whose LAST completed visit is in the day window and who
-- have nothing upcoming. The last visit (not any visit) is what "inactive"
-- means, and the per-visit dedupe key means once per cycle.
create or replace function public.list_retention_candidates(
  p_rule_prefix text,
  p_min_days integer,
  p_max_days integer,
  p_now timestamptz,
  p_limit integer
)
returns table (
  customer_id uuid,
  last_appointment_id uuid,
  last_completed_at timestamptz,
  staff_id uuid,
  staff_name text,
  service_slug text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with last_visits as (
    select distinct on (a.customer_id)
      a.id,
      a.customer_id,
      a.completed_at,
      a.staff_id
    from public.appointments a
    where a.status = 'completed'
      and a.completed_at is not null
    order by a.customer_id, a.completed_at desc, a.id desc
  )
  select
    lv.customer_id,
    lv.id,
    lv.completed_at,
    lv.staff_id,
    s.display_name,
    sv.slug
  from last_visits lv
  join public.customers c on c.id = lv.customer_id and length(btrim(c.mobile)) > 0
  left join public.staff s on s.id = lv.staff_id
  left join lateral (
    select svc.slug
    from public.appointment_services aps
    join public.services svc on svc.id = aps.service_id
    where aps.appointment_id = lv.id
    order by aps.created_at, svc.slug
    limit 1
  ) sv on true
  where lv.completed_at <= p_now - make_interval(days => greatest(p_min_days, 0))
    and lv.completed_at > p_now - make_interval(days => greatest(p_max_days, 0))
    and not exists (
      select 1
      from public.appointments u
      where u.customer_id = lv.customer_id
        and u.status in ('held', 'confirmed', 'checked_in', 'in_service')
        and u.starts_at >= p_now
    )
    and not exists (
      select 1
      from public.notification_outbox o
      where o.dedupe_key =
        p_rule_prefix || ':' || lv.customer_id::text || ':' || lv.id::text
    )
  order by lv.completed_at, lv.customer_id
  limit least(greatest(p_limit, 0), 100)
$$;

comment on function public.list_retention_candidates(text, integer, integer, timestamptz, integer) is
  'Inactive customers (last completed visit in the day window, nothing booked, not yet queued for the rule); service_role only';

-- A19: customers with a granted marketing consent and no greeting for this
-- festival date yet. STOP writes granted = false, so an opted-out customer is
-- never a candidate; the worker re-checks consent before sending anyway.
create or replace function public.list_festival_greeting_candidates(
  p_dedupe_prefix text,
  p_limit integer
)
returns table (
  customer_id uuid,
  full_name text,
  mobile text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.id, c.full_name, c.mobile
  from public.customers c
  where length(btrim(c.mobile)) > 0
    and exists (
      select 1
      from public.consents m
      where m.customer_id = c.id
        and m.type = 'marketing_messages'
        and m.granted
    )
    and not exists (
      select 1
      from public.notification_outbox o
      where o.dedupe_key = p_dedupe_prefix || ':' || c.id::text
    )
  order by c.id
  limit least(greatest(p_limit, 0), 100)
$$;

comment on function public.list_festival_greeting_candidates(text, integer) is
  'Marketing-opted-in customers without this festival greeting yet; service_role only';

revoke all on function public.list_completed_appointments_missing_a15(timestamptz, timestamptz, integer)
  from public, anon, authenticated;
revoke all on function public.list_retention_candidates(text, integer, integer, timestamptz, integer)
  from public, anon, authenticated;
revoke all on function public.list_festival_greeting_candidates(text, integer)
  from public, anon, authenticated;
grant execute on function public.list_completed_appointments_missing_a15(timestamptz, timestamptz, integer)
  to service_role;
grant execute on function public.list_retention_candidates(text, integer, integer, timestamptz, integer)
  to service_role;
grant execute on function public.list_festival_greeting_candidates(text, integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. Templates and rules
--
-- Same pattern as the A1-A4/A20/A21 seeds: stable code, provisional English
-- body, owner-editable later, `on conflict do nothing` never overwrites an
-- owner's edit. Bodies end with static text (Meta rejects a template that ends
-- with a parameter) and the marketing ones carry the STOP line.
-- ---------------------------------------------------------------------------

insert into public.message_templates
  (code, name, channel, language, body, variables, is_active)
values
  ('a15_thank_you_review', 'A15 thank you and review', 'whatsapp', 'en',
   'Hi {{customer_name}}, thank you for visiting HoneyGlow! We would love your private feedback: {{feedback_url}} {{google_review_line}} Reply STOP to stop offers.',
   '["customer_name", "feedback_url", "google_review_line"]'::jsonb,
   true),
  ('a16_complaint_alert', 'A16 complaint alert', 'whatsapp', 'en',
   'Low feedback alert: {{rating}}/5 from {{customer_name}}. {{comment_line}} Please follow up from the dashboard.',
   '["rating", "customer_name", "comment_line"]'::jsonb,
   true),
  ('a17_rebooking_nudge', 'A17 rebooking nudge', 'whatsapp', 'en',
   'Hi {{customer_name}}, it has been a while since your last visit with {{staff_name}}. Ready for a fresh cut? Rebook in one tap: {{rebook_url}} Reply STOP to stop offers.',
   '["customer_name", "staff_name", "rebook_url"]'::jsonb,
   true),
  ('a18_win_back', 'A18 win-back', 'whatsapp', 'en',
   'Hi {{customer_name}}, we miss you at HoneyGlow! {{offer_line}} Book again: {{rebook_url}} Reply STOP to stop offers.',
   '["customer_name", "offer_line", "rebook_url"]'::jsonb,
   true),
  ('a19_festival_greeting', 'A19 festival greeting', 'whatsapp', 'en',
   'Hi {{customer_name}}, happy {{festival_name}} from HoneyGlow! {{coupon_line}} Reply STOP to stop offers.',
   '["customer_name", "festival_name", "coupon_line"]'::jsonb,
   true)
on conflict (code, language) do nothing;

-- A16 alerts the owner/desk: it is operational, so the rule is enabled even
-- though the customer-facing retention rules are marketing. Every rule can be
-- switched off by the owner from the dashboard.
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
  ('a15_thank_you_review', 'A15 thank you and review',
   'Thank the customer 2 hours after the visit and ask for private feedback plus the same Google review link for everyone.',
   'appointment.completed', 120),
  ('a16_complaint_alert', 'A16 complaint alert',
   'Alert the owner/desk when a private rating is low, so they can follow up.',
   'feedback.low_rating', 0),
  ('a17_rebooking_nudge', 'A17 rebooking nudge',
   'Nudge a customer 21 days after their last visit when nothing is booked, with a one-tap rebook link.',
   'customer.inactive_21d', 0),
  ('a18_win_back', 'A18 win-back',
   'Offer a win-back message with an expiry date after 60 days inactive.',
   'customer.inactive_60d', 0),
  ('a19_festival_greeting', 'A19 festival greeting',
   'Send an owner-configured festival greeting and coupon to opted-in customers.',
   'festival.date', 0)
) as v (code, name, description, trigger_event, timing_offset_minutes)
join public.message_templates t on t.code = v.code and t.language = 'en'
on conflict (code) do nothing;
