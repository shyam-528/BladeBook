-- Phase 3 T3: OTP storage, booking-attempt rate limiting and a real
-- manage-token hash column.
--
-- Applied migrations are never edited. This file:
--   1. replaces appointments.manage_token (uuid, too small for a SHA-256
--      digest) with manage_token_hash (text) and updates the trigger function
--      that referenced it;
--   2. adds otp_codes and rate_limit_events, both service-role only;
--   3. adds the OTP and rate-limit settings defaults.
--
-- No production data exists, so the old token column is dropped outright
-- rather than kept alongside the new one. The default keeps rows written by
-- the demo seed or by admin SQL unguessable; the application always supplies
-- its own hash.

-- ---------------------------------------------------------------------------
-- 1. Manage tokens: store the full SHA-256 digest.
-- ---------------------------------------------------------------------------

alter table public.appointments
  add column manage_token_hash text not null
    default encode(extensions.gen_random_bytes(32), 'hex');

alter table public.appointments
  add constraint appointments_manage_token_hash_key unique (manage_token_hash);

alter table public.appointments drop column manage_token;

comment on column public.appointments.manage_token_hash is
  'SHA-256 hex digest of the manage token. The raw token is shown to the client once and never stored.';

-- The security-hardening trigger compared manage_token between old and new.
-- Replaced verbatim apart from that column, so customer and barber updates
-- stay exactly as restricted as before.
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

  -- Customer: may only cancel. notes, manage_token_hash, cancelled_at and
  -- every money/customer/time/progress field are compared, not just some.
  if new.customer_id is distinct from old.customer_id
     or new.staff_id is distinct from old.staff_id
     or new.starts_at is distinct from old.starts_at
     or new.blocked_until is distinct from old.blocked_until
     or new.duration_minutes is distinct from old.duration_minutes
     or new.price_paise is distinct from old.price_paise
     or new.source is distinct from old.source
     or new.hold_expires_at is distinct from old.hold_expires_at
     or new.manage_token_hash is distinct from old.manage_token_hash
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
-- 2. OTP codes: hashed, expiring and attempt-limited.
-- ---------------------------------------------------------------------------

create table public.otp_codes (
  id uuid primary key default gen_random_uuid(),
  mobile text not null,
  -- Salted scrypt digest, never the code itself.
  code_hash text not null,
  purpose text not null default 'booking',
  expires_at timestamptz not null,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  ip inet,
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  constraint otp_codes_mobile_not_blank check (length(btrim(mobile)) > 0),
  constraint otp_codes_attempts_non_negative check (attempts >= 0),
  constraint otp_codes_max_attempts_positive check (max_attempts > 0)
);

create index otp_codes_mobile_created_idx on public.otp_codes (mobile, purpose, created_at desc);
create index otp_codes_ip_created_idx on public.otp_codes (ip, created_at desc) where ip is not null;

alter table public.otp_codes enable row level security;

-- No policies on purpose: codes are reached only by the service role.
revoke all on public.otp_codes from anon, authenticated;
grant select, insert, update, delete on public.otp_codes to service_role;

-- ---------------------------------------------------------------------------
-- 3. Booking-attempt rate limiting.
-- ---------------------------------------------------------------------------
-- OTP limits are derived from otp_codes rows in the window. Hold and confirm
-- attempts have no other row to count, so each attempt is recorded here and
-- the window is counted per IP.

create table public.rate_limit_events (
  id bigint generated always as identity primary key,
  action text not null,
  bucket_key text not null,
  created_at timestamptz not null default now(),
  constraint rate_limit_events_action_not_blank check (length(btrim(action)) > 0),
  constraint rate_limit_events_bucket_not_blank check (length(btrim(bucket_key)) > 0)
);

create index rate_limit_events_lookup_idx
  on public.rate_limit_events (action, bucket_key, created_at desc);

alter table public.rate_limit_events enable row level security;

revoke all on public.rate_limit_events from anon, authenticated;
grant select, insert, update, delete on public.rate_limit_events to service_role;
grant usage, select on sequence public.rate_limit_events_id_seq to service_role;

-- ---------------------------------------------------------------------------
-- 4. Settings defaults (developer decision: limits are configurable).
-- ---------------------------------------------------------------------------

insert into public.settings (key, value, description)
values
  ('otp_ttl_minutes', '5'::jsonb, 'How long a mobile OTP stays valid, in minutes'),
  ('otp_max_attempts', '5'::jsonb, 'Wrong OTP attempts allowed before the code is burned'),
  ('otp_rate_limit_per_hour', '3'::jsonb, 'OTP requests allowed per mobile (and per IP) per hour'),
  ('booking_rate_limit_per_hour', '10'::jsonb, 'Hold and confirm attempts allowed per IP per hour')
on conflict (key) do nothing;
