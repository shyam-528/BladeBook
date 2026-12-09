-- Money: payments, refunds, coupons, loyalty, referrals and commissions.
-- All amounts are integer paise.

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid references public.appointments (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  provider text not null default 'razorpay',
  provider_order_id text,
  provider_payment_id text unique,
  amount_paise integer not null,
  currency text not null default 'INR',
  status public.payment_status not null default 'created',
  method public.payment_method,
  purpose public.payment_purpose not null default 'full',
  idempotency_key text not null unique,
  notes jsonb not null default '{}'::jsonb,
  captured_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_amount_positive check (amount_paise > 0),
  constraint payments_currency_format check (currency ~ '^[A-Z]{3}$')
);

create index payments_appointment_idx on public.payments (appointment_id);
create index payments_customer_idx on public.payments (customer_id);
create index payments_status_idx on public.payments (status);
create index payments_provider_order_idx on public.payments (provider_order_id);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete restrict,
  provider_refund_id text unique,
  amount_paise integer not null,
  reason text,
  status public.refund_status not null default 'pending',
  idempotency_key text not null unique,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint refunds_amount_positive check (amount_paise > 0)
);

create index refunds_payment_idx on public.refunds (payment_id);

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  description text,
  discount_type public.discount_type not null,
  discount_value integer not null,
  max_discount_paise integer,
  min_order_paise integer not null default 0,
  valid_from timestamptz,
  valid_until timestamptz,
  max_redemptions integer,
  redemption_count integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coupons_discount_positive check (discount_value > 0),
  constraint coupons_percent_range check (discount_type <> 'percent' or discount_value between 1 and 100),
  constraint coupons_max_discount_positive check (max_discount_paise is null or max_discount_paise > 0),
  constraint coupons_min_order_non_negative check (min_order_paise >= 0),
  constraint coupons_validity_range check (valid_from is null or valid_until is null or valid_until > valid_from),
  constraint coupons_max_redemptions_positive check (max_redemptions is null or max_redemptions > 0),
  constraint coupons_redemption_count_non_negative check (redemption_count >= 0)
);

-- Append-only: balances are derived by summing entries, never by editing rows.
create table public.loyalty_ledger (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete restrict,
  appointment_id uuid references public.appointments (id) on delete set null,
  kind public.loyalty_entry_kind not null,
  points integer not null,
  reason text,
  created_at timestamptz not null default now(),
  constraint loyalty_ledger_points_sign check (
    (kind = 'earn' and points > 0)
    or (kind in ('redeem', 'expire') and points < 0)
    or (kind = 'adjust' and points <> 0)
  )
);

create index loyalty_ledger_customer_idx on public.loyalty_ledger (customer_id, created_at desc);

-- A visit can earn or redeem at most once per kind.
create unique index loyalty_ledger_once_per_visit
on public.loyalty_ledger (customer_id, appointment_id, kind)
where appointment_id is not null;

create trigger loyalty_ledger_append_only
before update or delete on public.loyalty_ledger
for each row execute function public.reject_mutation();

create table public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_customer_id uuid not null references public.customers (id) on delete cascade,
  referred_customer_id uuid not null unique references public.customers (id) on delete cascade,
  status public.referral_status not null default 'pending',
  reward_points integer not null default 0,
  qualified_at timestamptz,
  rewarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint referrals_no_self_referral check (referrer_customer_id <> referred_customer_id),
  constraint referrals_reward_non_negative check (reward_points >= 0)
);

create index referrals_referrer_idx on public.referrals (referrer_customer_id);

create table public.commission_rules (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid references public.staff (id) on delete cascade,
  service_id uuid references public.services (id) on delete cascade,
  commission_percent numeric(5, 2) not null,
  effective_from date not null default current_date,
  effective_to date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint commission_rules_percent_range check (commission_percent between 0 and 100),
  constraint commission_rules_date_range check (effective_to is null or effective_to >= effective_from)
);

create unique index commission_rules_key
on public.commission_rules (staff_id, service_id, effective_from) nulls not distinct;

create trigger payments_set_updated_at
before update on public.payments
for each row execute function public.set_updated_at();

create trigger refunds_set_updated_at
before update on public.refunds
for each row execute function public.set_updated_at();

create trigger coupons_set_updated_at
before update on public.coupons
for each row execute function public.set_updated_at();

create trigger referrals_set_updated_at
before update on public.referrals
for each row execute function public.set_updated_at();

create trigger commission_rules_set_updated_at
before update on public.commission_rules
for each row execute function public.set_updated_at();
