-- Operations: products and stock, expenses, feedback, the append-only audit
-- log, and editable settings seeded with the SPEC section 6 defaults.

create table public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique,
  name text not null,
  description text,
  price_paise integer not null default 0,
  stock_quantity integer not null default 0,
  reorder_level integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_price_non_negative check (price_paise >= 0),
  constraint products_stock_non_negative check (stock_quantity >= 0),
  constraint products_reorder_level_non_negative check (reorder_level >= 0)
);

create index products_low_stock_idx on public.products (stock_quantity, reorder_level) where is_active;

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete restrict,
  delta integer not null,
  reason public.stock_movement_reason not null,
  note text,
  staff_id uuid references public.staff (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint stock_movements_delta_non_zero check (delta <> 0)
);

create index stock_movements_product_idx on public.stock_movements (product_id, created_at desc);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  amount_paise integer not null,
  spent_at timestamptz not null default now(),
  vendor text,
  note text,
  receipt_url text,
  created_by uuid references public.staff (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expenses_amount_positive check (amount_paise > 0)
);

create index expenses_spent_idx on public.expenses (spent_at desc);

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid unique references public.appointments (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  rating smallint not null,
  comment text,
  is_public boolean not null default false,
  google_review_clicked boolean not null default false,
  created_at timestamptz not null default now(),
  constraint feedback_rating_range check (rating between 1 and 5)
);

create index feedback_customer_idx on public.feedback (customer_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_auth_user_id uuid,
  actor_staff_id uuid references public.staff (id) on delete set null,
  actor_role text,
  action text not null,
  entity_table text,
  entity_id text,
  before jsonb,
  after jsonb,
  ip inet,
  user_agent text,
  created_at timestamptz not null default now()
);

create index audit_log_created_idx on public.audit_log (created_at desc);
create index audit_log_entity_idx on public.audit_log (entity_table, entity_id);
create index audit_log_actor_idx on public.audit_log (actor_staff_id);

create trigger audit_log_append_only
before update or delete on public.audit_log
for each row execute function public.reject_mutation();

create table public.settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.staff (id) on delete set null
);

-- Configuration from SPEC section 6, not business data. The owner can edit
-- these rows later; the defaults are the proposed starting values.
insert into public.settings (key, value, description)
values
  ('timezone', '"Asia/Kolkata"'::jsonb, 'Business timezone; timestamps are stored in UTC'),
  ('slot_step_minutes', '15'::jsonb, 'Slot step in minutes'),
  ('cleanup_buffer_minutes', '5'::jsonb, 'Clean-up buffer after a service in minutes'),
  ('book_ahead_days', '30'::jsonb, 'How far ahead bookings are allowed, in days'),
  ('min_notice_minutes', '30'::jsonb, 'Minimum notice before a booking, in minutes'),
  ('hold_minutes', '5'::jsonb, 'How long a slot is held while verifying or paying, in minutes'),
  ('free_cancel_hours', '2'::jsonb, 'Free cancel or reschedule until this many hours before'),
  ('late_grace_minutes', '10'::jsonb, 'Late-arrival grace in minutes'),
  ('deposit_paise', '10000'::jsonb, 'Deposit in paise (100 rupees)'),
  ('deposit_after_no_shows', '2'::jsonb, 'Deposit required after this many no-shows'),
  ('deposit_no_show_window_days', '90'::jsonb, 'No-show lookback window for the deposit rule, in days'),
  ('max_upcoming_bookings_per_mobile', '2'::jsonb, 'Maximum upcoming bookings per mobile number')
on conflict (key) do nothing;

create trigger products_set_updated_at
before update on public.products
for each row execute function public.set_updated_at();

create trigger expenses_set_updated_at
before update on public.expenses
for each row execute function public.set_updated_at();

create trigger settings_set_updated_at
before update on public.settings
for each row execute function public.set_updated_at();
