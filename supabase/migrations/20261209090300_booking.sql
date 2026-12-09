-- Booking: appointments, their service snapshots, waitlist and walk-in queue.
-- The database is the source of truth: no two active appointments for one
-- barber may overlap, and only the documented status flow is accepted.

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete restrict,
  staff_id uuid not null references public.staff (id) on delete restrict,
  status public.appointment_status not null default 'held',
  source public.appointment_source not null default 'online',
  starts_at timestamptz not null,
  -- Service end plus the clean-up buffer. Drives the exclusion constraint.
  blocked_until timestamptz not null,
  duration_minutes integer not null,
  -- Snapshot of the price, so later catalogue edits never change history.
  price_paise integer not null default 0,
  hold_expires_at timestamptz,
  manage_token uuid not null default gen_random_uuid(),
  notes text,
  cancel_reason text,
  checked_in_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint appointments_range_valid check (blocked_until > starts_at),
  constraint appointments_duration_positive check (duration_minutes > 0),
  constraint appointments_price_non_negative check (price_paise >= 0),
  constraint appointments_manage_token_key unique (manage_token)
);

-- The exact guarantee from SPEC section 5. Keep this constraint verbatim.
alter table public.appointments
  add constraint no_double_booking
  exclude using gist (
    staff_id with =,
    tstzrange(starts_at, blocked_until) with &&
  ) where (status in ('held', 'confirmed', 'checked_in', 'in_service'));

create index appointments_staff_starts_idx on public.appointments (staff_id, starts_at desc);
create index appointments_customer_starts_idx on public.appointments (customer_id, starts_at desc);
create index appointments_status_starts_idx on public.appointments (status, starts_at);
create index appointments_hold_expiry_idx on public.appointments (hold_expires_at) where status = 'held';

create table public.appointment_services (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  service_id uuid not null references public.services (id) on delete restrict,
  service_name text not null,
  price_paise integer not null,
  duration_minutes integer not null,
  quantity integer not null default 1,
  created_at timestamptz not null default now(),
  constraint appointment_services_snapshot_price check (price_paise >= 0),
  constraint appointment_services_snapshot_duration check (duration_minutes > 0),
  constraint appointment_services_quantity check (quantity between 1 and 20),
  constraint appointment_services_appointment_service_key unique (appointment_id, service_id)
);

create index appointment_services_appointment_idx on public.appointment_services (appointment_id);
create index appointment_services_service_idx on public.appointment_services (service_id);

create table public.waitlist (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  service_id uuid references public.services (id) on delete set null,
  staff_id uuid references public.staff (id) on delete set null,
  desired_from timestamptz not null,
  desired_to timestamptz not null,
  status public.waitlist_status not null default 'waiting',
  offer_expires_at timestamptz,
  offered_appointment_id uuid references public.appointments (id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint waitlist_range_valid check (desired_to > desired_from)
);

create index waitlist_status_idx on public.waitlist (status, desired_from);
create index waitlist_customer_idx on public.waitlist (customer_id);

create table public.walkin_queue (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers (id) on delete set null,
  guest_name text,
  guest_mobile text,
  service_id uuid references public.services (id) on delete set null,
  staff_id uuid references public.staff (id) on delete set null,
  status public.walkin_status not null default 'waiting',
  joined_at timestamptz not null default now(),
  called_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  estimated_wait_minutes integer,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint walkin_queue_identified check (customer_id is not null or guest_mobile is not null),
  constraint walkin_queue_estimated_wait check (estimated_wait_minutes is null or estimated_wait_minutes >= 0)
);

create index walkin_queue_status_idx on public.walkin_queue (status, joined_at);
create index walkin_queue_customer_idx on public.walkin_queue (customer_id);

-- ---------------------------------------------------------------------------
-- Status flow: held -> confirmed -> checked_in -> in_service -> completed.
-- Side exits: expired (from held), cancelled, no_show. Everything else fails.
-- ---------------------------------------------------------------------------
create or replace function public.validate_appointment_status()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  allowed boolean;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'held' then
      raise exception 'an appointment must start as held, got %', new.status;
    end if;
    return new;
  end if;

  if new.status = old.status then
    return new;
  end if;

  allowed := case old.status::text
    when 'held' then new.status::text in ('confirmed', 'expired', 'cancelled')
    when 'confirmed' then new.status::text in ('checked_in', 'cancelled', 'no_show')
    when 'checked_in' then new.status::text in ('in_service', 'cancelled', 'no_show')
    when 'in_service' then new.status::text in ('completed')
    else false
  end;

  if not allowed then
    raise exception 'invalid appointment status transition: % -> %', old.status, new.status;
  end if;

  return new;
end;
$$;

create trigger appointments_validate_status
before insert or update of status on public.appointments
for each row execute function public.validate_appointment_status();

-- blocked_until must cover the service itself; the buffer is added on top.
create or replace function public.validate_appointment_range()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.blocked_until < new.starts_at + make_interval(mins => new.duration_minutes) then
    raise exception 'blocked_until must cover the full service duration';
  end if;
  return new;
end;
$$;

create trigger appointments_validate_range
before insert or update of starts_at, blocked_until, duration_minutes on public.appointments
for each row execute function public.validate_appointment_range();

-- A customer acting through their own JWT may only cancel; price, staff,
-- time and progress fields stay server-controlled.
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
    return new;
  end if;
  if private.current_customer_id() is null then
    return new;
  end if;

  if new.customer_id is distinct from old.customer_id
     or new.staff_id is distinct from old.staff_id
     or new.starts_at is distinct from old.starts_at
     or new.blocked_until is distinct from old.blocked_until
     or new.duration_minutes is distinct from old.duration_minutes
     or new.price_paise is distinct from old.price_paise
     or new.source is distinct from old.source
     or new.hold_expires_at is distinct from old.hold_expires_at
     or new.checked_in_at is distinct from old.checked_in_at
     or new.started_at is distinct from old.started_at
     or new.completed_at is distinct from old.completed_at then
    raise exception 'customers may only cancel their own appointment';
  end if;

  if new.status is distinct from old.status and new.status <> 'cancelled' then
    raise exception 'customers may only cancel their own appointment';
  end if;

  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.cancelled_at := coalesce(new.cancelled_at, now());
  end if;

  return new;
end;
$$;

create trigger appointments_guard_customer_update
before update on public.appointments
for each row execute function public.guard_appointment_customer_update();

create trigger appointments_set_updated_at
before update on public.appointments
for each row execute function public.set_updated_at();

create trigger waitlist_set_updated_at
before update on public.waitlist
for each row execute function public.set_updated_at();

create trigger walkin_queue_set_updated_at
before update on public.walkin_queue
for each row execute function public.set_updated_at();
