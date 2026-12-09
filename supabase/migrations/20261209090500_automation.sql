-- Automation: rules, templates, the transactional outbox, delivery log and
-- de-duplicated provider webhook events.

create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  channel public.message_channel not null,
  language text not null default 'en',
  body text not null,
  variables jsonb not null default '[]'::jsonb,
  provider_template_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.automation_rules (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text,
  trigger_event text not null,
  channel public.message_channel,
  template_id uuid references public.message_templates (id) on delete set null,
  timing_offset_minutes integer,
  is_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index automation_rules_template_idx on public.automation_rules (template_id);

create table public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  -- Unique message key: appointment, rule and scheduled time. A retry or a
  -- duplicate webhook can never enqueue the same message twice.
  dedupe_key text not null unique,
  customer_id uuid references public.customers (id) on delete cascade,
  appointment_id uuid references public.appointments (id) on delete set null,
  template_id uuid references public.message_templates (id) on delete set null,
  channel public.message_channel not null,
  recipient text not null,
  payload jsonb not null default '{}'::jsonb,
  status public.outbox_status not null default 'pending',
  scheduled_at timestamptz not null default now(),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  locked_at timestamptz,
  locked_by text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_outbox_attempts_non_negative check (attempts >= 0),
  constraint notification_outbox_max_attempts_range check (max_attempts between 1 and 10)
);

create index notification_outbox_due_idx on public.notification_outbox (status, scheduled_at);
create index notification_outbox_appointment_idx on public.notification_outbox (appointment_id);
create index notification_outbox_customer_idx on public.notification_outbox (customer_id);

create table public.delivery_events (
  id uuid primary key default gen_random_uuid(),
  outbox_id uuid references public.notification_outbox (id) on delete cascade,
  provider_event_id text unique,
  provider_message_id text,
  event_type text not null,
  status text not null,
  error text,
  occurred_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index delivery_events_outbox_idx on public.delivery_events (outbox_id);
create index delivery_events_provider_message_idx on public.delivery_events (provider_message_id);

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider public.webhook_provider not null,
  event_id text not null,
  event_type text,
  payload jsonb not null,
  signature_verified boolean not null default false,
  status public.webhook_status not null default 'received',
  processed_at timestamptz,
  error text,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  -- Duplicate provider deliveries are rejected by this key.
  constraint webhook_events_provider_event_key unique (provider, event_id)
);

create index webhook_events_status_idx on public.webhook_events (status, received_at);

create trigger message_templates_set_updated_at
before update on public.message_templates
for each row execute function public.set_updated_at();

create trigger automation_rules_set_updated_at
before update on public.automation_rules
for each row execute function public.set_updated_at();

create trigger notification_outbox_set_updated_at
before update on public.notification_outbox
for each row execute function public.set_updated_at();
