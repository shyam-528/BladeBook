-- Catalogue: services, staff skills, opening hours, exceptions and holidays.

create table public.services (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  category text,
  price_paise integer not null,
  duration_minutes integer not null,
  is_published boolean not null default false,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint services_price_non_negative check (price_paise >= 0),
  constraint services_duration_range check (duration_minutes > 0 and duration_minutes <= 600),
  constraint services_name_not_blank check (length(btrim(name)) > 0)
);

create index services_public_idx on public.services (is_published, is_active, sort_order);

create table public.staff_services (
  staff_id uuid not null references public.staff (id) on delete cascade,
  service_id uuid not null references public.services (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (staff_id, service_id)
);

create index staff_services_service_idx on public.staff_services (service_id);

create table public.working_hours (
  id uuid primary key default gen_random_uuid(),
  -- NULL staff_id means shop-wide opening hours.
  staff_id uuid references public.staff (id) on delete cascade,
  weekday smallint not null,
  opens_at time not null,
  closes_at time not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint working_hours_weekday_range check (weekday between 0 and 6),
  constraint working_hours_time_range check (opens_at < closes_at),
  constraint working_hours_slot_key unique nulls not distinct (staff_id, weekday, opens_at)
);

create index working_hours_staff_weekday_idx on public.working_hours (staff_id, weekday);

create table public.time_off (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text,
  created_by uuid references public.staff (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint time_off_range_valid check (ends_at > starts_at)
);

create index time_off_staff_idx on public.time_off (staff_id, starts_at);

-- One barber cannot have two overlapping absences.
alter table public.time_off
  add constraint time_off_no_overlap
  exclude using gist (
    staff_id with =,
    tstzrange(starts_at, ends_at) with &&
  );

create table public.holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null unique,
  name text not null,
  is_closed boolean not null default true,
  opens_at time,
  closes_at time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint holidays_hours check (
    is_closed
    or (opens_at is not null and closes_at is not null and opens_at < closes_at)
  )
);

create trigger services_set_updated_at
before update on public.services
for each row execute function public.set_updated_at();

create trigger working_hours_set_updated_at
before update on public.working_hours
for each row execute function public.set_updated_at();

create trigger time_off_set_updated_at
before update on public.time_off
for each row execute function public.set_updated_at();

create trigger holidays_set_updated_at
before update on public.holidays
for each row execute function public.set_updated_at();
