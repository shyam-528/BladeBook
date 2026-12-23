-- Phase 7 T2: loyalty (A20), referrals (A21) and online coupon redemption.
--
-- ## Coupons on a booking
--
-- `appointments` keeps the coupon snapshot (`coupon_id`, `coupon_code`), the
-- server-computed `discount_paise` and the already-discounted `price_paise`,
-- plus `coupon_redeemed_at`, the exactly-once marker for the redemption count.
-- `redeem_booking_coupon` flips that marker under the appointment's row lock
-- before incrementing `coupons.redemption_count`: a retry, a duplicate webhook
-- or two concurrent callers can only ever count one redemption per
-- appointment. `apply_booking_coupon` stores the snapshot on a held row once;
-- a retry returns the stored answer instead of discounting twice.
--
-- ## Loyalty and referral reference rows
--
-- A20 runs on a completed visit (+1 stamp, reward at every 10th). A21 runs
-- when a referred friend completes the first paid visit and credits both
-- customers through `loyalty_ledger` `adjust` entries. Their templates and
-- rules follow the A1-A4 seeds: the code is stable, the English body is
-- provisional, and `on conflict do nothing` never overwrites owner edits.

-- ---------------------------------------------------------------------------
-- Appointment coupon snapshot
-- ---------------------------------------------------------------------------

alter table public.appointments
  add column coupon_id uuid references public.coupons (id) on delete restrict,
  add column coupon_code text,
  add column discount_paise integer not null default 0,
  add column coupon_redeemed_at timestamptz,
  add constraint appointments_discount_non_negative check (discount_paise >= 0),
  add constraint appointments_coupon_snapshot check (
    coupon_id is not null
    or (coupon_code is null and discount_paise = 0 and coupon_redeemed_at is null)
  ),
  add constraint appointments_coupon_redeemed_after_apply check (
    coupon_redeemed_at is null or coupon_id is not null
  );

create index appointments_coupon_idx on public.appointments (coupon_id)
  where coupon_id is not null;

-- ---------------------------------------------------------------------------
-- Apply: snapshot the coupon and the server-computed discount on a held row
-- ---------------------------------------------------------------------------

create or replace function public.apply_booking_coupon(
  p_appointment_id uuid,
  p_coupon_id uuid,
  p_coupon_code text,
  p_discount_paise integer
)
returns table (coupon_id uuid, coupon_code text, discount_paise integer)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_discount_paise is null or p_discount_paise <= 0 then
    return;
  end if;

  update public.appointments a
  set coupon_id = p_coupon_id,
      coupon_code = p_coupon_code,
      discount_paise = p_discount_paise,
      price_paise = greatest(0, a.price_paise - p_discount_paise)
  where a.id = p_appointment_id
    and a.status = 'held'
    and a.coupon_id is null;

  -- One row when the coupon is (now) stored: either this call applied it or an
  -- earlier retry did. No row when the hold is gone or never had a coupon.
  return query
    select a.coupon_id, a.coupon_code, a.discount_paise
    from public.appointments a
    where a.id = p_appointment_id
      and a.coupon_id is not null;
end;
$$;

comment on function public.apply_booking_coupon(uuid, uuid, text, integer) is
  'Snapshots a coupon and the server-computed discount onto a held appointment once; service_role only';

-- ---------------------------------------------------------------------------
-- Redeem: count exactly one redemption per appointment
-- ---------------------------------------------------------------------------

create or replace function public.redeem_booking_coupon(
  p_appointment_id uuid,
  p_now timestamptz
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_coupon_id uuid;
  v_discount integer;
begin
  -- The guarded marker update is the lock: a concurrent caller waits on this
  -- row, then re-checks the WHERE and finds coupon_redeemed_at already set, so
  -- it updates nothing and returns 0. Only a confirmed booking can redeem.
  update public.appointments a
  set coupon_redeemed_at = p_now
  where a.id = p_appointment_id
    and a.coupon_id is not null
    and a.coupon_redeemed_at is null
    and a.status in ('confirmed', 'checked_in', 'in_service', 'completed')
  returning a.coupon_id, a.discount_paise into v_coupon_id, v_discount;

  if v_coupon_id is null then
    return 0;
  end if;

  update public.coupons c
  set redemption_count = c.redemption_count + 1
  where c.id = v_coupon_id;

  return v_discount;
end;
$$;

comment on function public.redeem_booking_coupon(uuid, timestamptz) is
  'Counts one coupon redemption per appointment exactly once (guarded marker); service_role only';

-- ---------------------------------------------------------------------------
-- Healing sweep: completed visits without a loyalty earn entry
-- ---------------------------------------------------------------------------

create or replace function public.list_completed_appointments_missing_loyalty(
  p_limit integer
)
returns table (
  id uuid,
  customer_id uuid,
  status public.appointment_status,
  starts_at timestamptz,
  completed_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.id, a.customer_id, a.status, a.starts_at, a.completed_at
  from public.appointments a
  where a.status = 'completed'
    and not exists (
      select 1
      from public.loyalty_ledger l
      where l.appointment_id = a.id
        and l.kind = 'earn'
    )
  order by a.completed_at nulls last, a.starts_at, a.id
  limit least(greatest(p_limit, 0), 100)
$$;

comment on function public.list_completed_appointments_missing_loyalty(integer) is
  'Completed visits with no loyalty earn entry, oldest first, for the healing sweep; service_role only';

-- ---------------------------------------------------------------------------
-- A20/A21 reference rows
-- ---------------------------------------------------------------------------

insert into public.message_templates
  (code, name, channel, language, body, variables, is_active)
values
  ('a20_loyalty', 'A20 loyalty', 'whatsapp', 'en',
   'Hi {{customer_name}}, thank you for visiting HoneyGlow! You have {{stamp_count}} stamp(s) on your card. {{reward_line}}',
   '["customer_name", "stamp_count", "reward_line"]'::jsonb,
   true),
  ('a21_referral', 'A21 referral', 'whatsapp', 'en',
   'Hi {{customer_name}}, {{credit_line}}',
   '["customer_name", "credit_line"]'::jsonb,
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
  0,
  v.is_enabled
from (values
  ('a20_loyalty', 'A20 loyalty',
   'Add a stamp after a completed visit and announce the reward on every 10th.',
   'appointment.completed', true),
  ('a21_referral', 'A21 referral',
   'Credit both customers when a referred friend completes the first paid visit.',
   'referral.first_paid_visit', true)
) as v (code, name, description, trigger_event, is_enabled)
join public.message_templates t on t.code = v.code and t.language = 'en'
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- Grants: the booking/coupon writes run on the server's service role only.
-- ---------------------------------------------------------------------------

revoke all on function public.apply_booking_coupon(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.redeem_booking_coupon(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.list_completed_appointments_missing_loyalty(integer) from public, anon, authenticated;
