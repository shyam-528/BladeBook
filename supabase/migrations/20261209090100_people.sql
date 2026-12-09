-- People: customers, roles, staff, consents.
-- Identities come from Supabase auth.users; only name and mobile are required.

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  full_name text not null,
  mobile text not null,
  email text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customers_mobile_key unique (mobile),
  constraint customers_full_name_not_blank check (length(btrim(full_name)) > 0),
  constraint customers_mobile_not_blank check (length(btrim(mobile)) >= 8),
  constraint customers_email_format check (email is null or email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);

create index customers_auth_user_idx on public.customers (auth_user_id);

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  code public.staff_role not null unique,
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

-- Reference data, not business data: the three roles named in SPEC section 10.
insert into public.roles (code, name)
values
  ('owner', 'Owner'),
  ('receptionist', 'Receptionist'),
  ('barber', 'Barber')
on conflict (code) do nothing;

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  role_id uuid not null references public.roles (id) on delete restrict,
  display_name text not null,
  title text,
  bio text,
  photo_url text,
  mobile text,
  email text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_display_name_not_blank check (length(btrim(display_name)) > 0)
);

create index staff_role_idx on public.staff (role_id);
create index staff_active_idx on public.staff (is_active, sort_order);

create table public.consents (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  type public.consent_type not null,
  granted boolean not null,
  policy_version text,
  source text,
  granted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint consents_customer_type_key unique (customer_id, type),
  constraint consents_state_dates check (
    (granted and revoked_at is null) or (not granted)
  )
);

create index consents_customer_idx on public.consents (customer_id);

create trigger customers_set_updated_at
before update on public.customers
for each row execute function public.set_updated_at();

create trigger staff_set_updated_at
before update on public.staff
for each row execute function public.set_updated_at();

create trigger consents_set_updated_at
before update on public.consents
for each row execute function public.set_updated_at();
