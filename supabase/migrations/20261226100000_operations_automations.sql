-- Phase 7 T4: operations automations A14, A23, A24, A25 and A26.
--
--   A14 daily cash-up     at closing, owner totals by method/barber + unpaid
--   A23 calendar sync     one-way appointment changes -> barber calendars
--   A24 low stock         below reorder level -> reorder list + owner alert
--   A25 weekly report     Monday morning, previous ISO week
--   A26 system watch      failed outbox/webhook -> developer alert + dashboard
--
-- All four messages are owner/internal utility reports: no customer consent,
-- quiet hours or marketing cap applies (lib/automation/channels.ts classifies
-- the rule codes as owner). The outbox worker still re-checks each rule's
-- on/off switch just before sending.
--
-- ## OWNER INPUT NEEDED
--
-- Nothing is invented:
--   cash_up_time            ""     = use the day's closing time
--   weekly_report_time      "09:00" shop time (owner-editable)
--   developer_alert_recipient ""   = no A26 alert is sent; the dashboard still
--                                  shows the failures. Set the developer's
--                                  email or phone.
--
-- ## A23 credentials
--
-- Google OAuth credentials are NOT configured and no value is seeded. The
-- integration stub reads GOOGLE_CALENDAR_CLIENT_ID / _CLIENT_SECRET /
-- _REFRESH_TOKEN (names only, lib/integrations/calendar.ts) and fails visibly
-- without them. Each barber's calendar id must be configured when OAuth is set
-- up; the database event-id table below is per appointment, barber and provider.

-- ---------------------------------------------------------------------------
-- 1. A23: external event ids
-- ---------------------------------------------------------------------------

create table public.appointment_calendar_events (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  staff_id uuid not null references public.staff (id) on delete cascade,
  provider text not null,
  external_event_id text not null,
  -- The start the event was last written for: a reschedule makes it stale.
  synced_starts_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint appointment_calendar_events_unique
    unique (appointment_id, staff_id, provider),
  constraint appointment_calendar_events_external_unique
    unique (provider, external_event_id),
  constraint appointment_calendar_events_provider_not_blank
    check (length(btrim(provider)) > 0),
  constraint appointment_calendar_events_event_not_blank
    check (length(btrim(external_event_id)) > 0)
);

create index appointment_calendar_events_staff_idx
  on public.appointment_calendar_events (staff_id);

comment on table public.appointment_calendar_events is
  'A23: external calendar event id per appointment, barber and provider. The database is authoritative; service_role only.';
comment on column public.appointment_calendar_events.synced_starts_at is
  'The appointment start the external event was last written for; a different stored start means it needs an update.';

alter table public.appointment_calendar_events enable row level security;
-- No policy: only the service-role sync reads or writes this table.

create trigger appointment_calendar_events_set_updated_at
before update on public.appointment_calendar_events
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. A24: the reorder list (one open alert per product)
-- ---------------------------------------------------------------------------

create table public.product_reorder_alerts (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  -- Snapshot when the alert opened, for the message and the list.
  reorder_level integer not null,
  stock_quantity integer not null,
  opened_at timestamptz not null default now(),
  -- Set once the owner alert was queued; null means retry the enqueue.
  notified_at timestamptz,
  resolved_at timestamptz,
  resolved_reason text,
  created_at timestamptz not null default now(),
  constraint product_reorder_alerts_levels_non_negative
    check (reorder_level >= 0 and stock_quantity >= 0)
);

-- One open episode per product: a restock resolves it, the next drop opens a
-- new row (and therefore a new message key).
create unique index product_reorder_alerts_open_key
  on public.product_reorder_alerts (product_id)
  where resolved_at is null;

create index product_reorder_alerts_open_idx
  on public.product_reorder_alerts (opened_at)
  where resolved_at is null;

comment on table public.product_reorder_alerts is
  'A24: the reorder list. One open alert per product until restocked; service_role only.';

alter table public.product_reorder_alerts enable row level security;
-- No policy: the sync owns it; an inventory screen can add a policy in T5.

-- ---------------------------------------------------------------------------
-- 3. Owner configuration
-- ---------------------------------------------------------------------------

insert into public.settings (key, value, description)
values
  ('cash_up_time', '""'::jsonb,
   'A14 cash-up wall time (HH:MM, shop zone). Empty means "at closing time" from working hours.'),
  ('weekly_report_time', '"09:00"'::jsonb,
   'A25 Monday report wall time (HH:MM, shop zone).'),
  ('developer_alert_recipient', '""'::jsonb,
   'OWNER INPUT NEEDED: A26 developer alert recipient (email or phone). Empty sends no alert; the dashboard still shows failures. Never hard-code a personal number.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 4. Templates and rules
-- ---------------------------------------------------------------------------

insert into public.message_templates
  (code, name, channel, language, body, variables, is_active)
values
  ('a14_daily_cash_up', 'A14 daily cash-up', 'whatsapp', 'en',
   'Cash-up for {{cash_up_date}}: cash {{cash_total}}, UPI {{upi_total}}, card {{card_total}}, other {{other_total}}. Net collected {{net_total}}. By barber: {{barber_lines}} Unpaid: {{unpaid_lines}} Open the dashboard for details.',
   '["cash_up_date", "cash_total", "upi_total", "card_total", "other_total", "net_total", "barber_lines", "unpaid_lines"]'::jsonb,
   true),
  ('a24_low_stock', 'A24 low stock', 'whatsapp', 'en',
   'Low stock alert: {{product_name}} ({{sku}}) is at {{stock_quantity}}, below its reorder level of {{reorder_level}}. It is on the reorder list.',
   '["product_name", "sku", "stock_quantity", "reorder_level"]'::jsonb,
   true),
  ('a25_weekly_report', 'A25 weekly report', 'whatsapp', 'en',
   'Weekly report for {{week_label}}: revenue {{revenue_total}}, {{bookings_count}} bookings, {{no_show_count}} no-shows ({{no_show_rate}}), repeat rate {{repeat_rate}}. Busy hours: {{busy_hours}}. Open the dashboard for details.',
   '["week_label", "revenue_total", "bookings_count", "no_show_count", "no_show_rate", "repeat_rate", "busy_hours"]'::jsonb,
   true),
  ('a26_system_watch', 'A26 system watch', 'whatsapp', 'en',
   'System watch: {{failure_kind}} failed {{failure_count}} time(s) for {{failure_label}} between {{first_seen}} and {{last_seen}}. {{error_line}} Check the dashboard.',
   '["failure_kind", "failure_count", "failure_label", "first_seen", "last_seen", "error_line"]'::jsonb,
   true)
on conflict (code, language) do nothing;

-- A23 is an internal sync, not a message: its rule has no template.
insert into public.automation_rules
  (code, name, description, trigger_event, channel, template_id,
   timing_offset_minutes, is_enabled)
values
  ('a23_calendar_sync', 'A23 calendar sync',
   'Keep each barber''s Google Calendar in one-way sync with appointment changes. The database stays authoritative.',
   'appointment.changed', null, null, 0, true)
on conflict (code) do nothing;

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
  ('a14_daily_cash_up', 'A14 daily cash-up',
   'Send the owner the day''s totals by cash/UPI/card and barber plus the unpaid list at closing.',
   'schedule.closing', 0),
  ('a24_low_stock', 'A24 low stock',
   'Add a product below its reorder level to the reorder list and alert the owner once per episode.',
   'stock.below_reorder', 0),
  ('a25_weekly_report', 'A25 weekly report',
   'Send the owner the previous week''s revenue, bookings, no-shows, repeat rate and busy hours on Monday morning.',
   'schedule.monday_morning', 0),
  ('a26_system_watch', 'A26 system watch',
   'Alert the developer (configured recipient) about failed outbox rows and webhooks, deduped per signature and hour.',
   'system.failure', 0)
) as v (code, name, description, trigger_event, timing_offset_minutes)
join public.message_templates t on t.code = v.code and t.language = 'en'
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 5. A23 candidate query
--
-- One row per appointment the calendar may be out of date for:
--   upsert  an upcoming active appointment with no event for its current
--           barber, a stale start (rescheduled) or an event left on another
--           barber (barber changed);
--   delete  a terminal or finished appointment that still has an event.
--
-- The anti-join is in SQL so already-synced rows drop out and a repeated scan
-- makes progress. `p_now` is an input, so the window is fake-clock testable.
-- ---------------------------------------------------------------------------

create or replace function public.list_calendar_sync_candidates(
  p_provider text,
  p_now timestamptz,
  p_horizon timestamptz,
  p_limit integer
)
returns table (
  appointment_id uuid,
  kind text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with bounds as (
    select least(greatest(coalesce(p_limit, 0), 0), 100) as n
  ),
  upserts as (
    select a.id as appointment_id, 'upsert'::text as kind, a.starts_at
    from public.appointments a
    where a.status in ('confirmed', 'checked_in', 'in_service')
      and a.starts_at >= p_now - interval '1 hour'
      and a.starts_at <= p_horizon
      and (
        exists (
          select 1
          from public.appointment_calendar_events e
          where e.appointment_id = a.id
            and e.provider = p_provider
            and e.staff_id <> a.staff_id
        )
        or not exists (
          select 1
          from public.appointment_calendar_events e
          where e.appointment_id = a.id
            and e.provider = p_provider
            and e.staff_id = a.staff_id
            and e.synced_starts_at = a.starts_at
        )
      )
    order by a.starts_at, a.id
    limit (select n from bounds)
  ),
  deletes as (
    select a.id as appointment_id, 'delete'::text as kind, a.starts_at
    from public.appointments a
    where (a.status in ('cancelled', 'expired', 'no_show') or a.blocked_until < p_now)
      and exists (
        select 1
        from public.appointment_calendar_events e
        where e.appointment_id = a.id
          and e.provider = p_provider
      )
    order by a.starts_at, a.id
    limit (select n from bounds)
  )
  select rows.appointment_id, rows.kind
  from (
    select * from upserts
    union all
    select * from deletes
  ) rows
  order by rows.starts_at, rows.appointment_id
$$;

comment on function public.list_calendar_sync_candidates(text, timestamptz, timestamptz, integer) is
  'A23: appointments whose calendar event needs an upsert or delete for one provider; service_role only';

revoke all on function public.list_calendar_sync_candidates(text, timestamptz, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.list_calendar_sync_candidates(text, timestamptz, timestamptz, integer)
  to service_role;

revoke all on table public.appointment_calendar_events from anon, authenticated;
revoke all on table public.product_reorder_alerts from anon, authenticated;
