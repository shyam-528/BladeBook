-- Phase 7 T1: inbound WhatsApp support.
--
-- 1. whatsapp_bot_sessions: the A11 bot's small state machine, one row per
--    phone hash (never the raw mobile), service-role only.
-- 2. A11 handoff reference rows: the owner/desk message the bot enqueues when
--    a customer asks for a person or sends something the bot must not answer.
--
-- Reply text inside the 24-hour customer service window is free-form and does
-- not use an outbox template; only the handoff (to the owner/desk) does.
--
-- The bot and webhook code: apps/web/lib/server/whatsapp-bot.ts and
-- apps/web/lib/server/whatsapp-webhook.ts.

create table public.whatsapp_bot_sessions (
  id uuid primary key default gen_random_uuid(),
  -- SHA-256 of the normalised number with a fixed domain prefix
  -- (lib/automation/whatsapp-inbound.ts). Unique: one conversation per phone.
  phone_hash text not null,
  customer_id uuid references public.customers (id) on delete set null,
  state text not null default 'menu',
  -- Small JSON scratch space: offered services, offered slots, chosen service.
  context jsonb not null default '{}'::jsonb,
  -- The provider timestamp of the last message; the 24-hour service window
  -- is computed from it, never from the webhook arrival time.
  last_inbound_at timestamptz not null,
  -- An abandoned conversation starts over at the menu.
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_bot_sessions_phone_hash_key unique (phone_hash),
  constraint whatsapp_bot_sessions_phone_hash_format check (phone_hash ~ '^[0-9a-f]{64}$'),
  constraint whatsapp_bot_sessions_state_check
    check (state in ('menu', 'book_service', 'book_date', 'book_slot'))
);

create index whatsapp_bot_sessions_expires_idx on public.whatsapp_bot_sessions (expires_at);

comment on table public.whatsapp_bot_sessions is
  'A11 WhatsApp bot conversation state per phone hash; service-role only, expires after 30 idle minutes';
comment on column public.whatsapp_bot_sessions.phone_hash is
  'Irreversible phone pseudonym; the raw number is never stored here';

-- Service-role only: RLS on with no policies, and no grants for browser roles.
alter table public.whatsapp_bot_sessions enable row level security;
revoke all on public.whatsapp_bot_sessions from anon, authenticated;
grant select, insert, update, delete on public.whatsapp_bot_sessions to service_role;

create trigger whatsapp_bot_sessions_set_updated_at
before update on public.whatsapp_bot_sessions
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- A11 handoff message (owner/desk)
-- ---------------------------------------------------------------------------

-- The bot replies to the customer directly; this template is only the
-- internal "a person is needed" note. It ends with static text (Meta rejects
-- templates that end with a parameter) and uses only the variables the bot
-- provides. No provider_template_name is set: until an approved WhatsApp
-- template exists, email is the deliverable channel and a WhatsApp send fails
-- visibly in the delivery log instead of being invented.
insert into public.message_templates
  (code, name, channel, language, body, variables, is_active)
values
  ('a11_whatsapp_bot_handoff', 'A11 WhatsApp bot handoff', 'whatsapp', 'en',
   'WhatsApp handoff: {{customer_label}} ({{sender_phone}}) wrote: {{message_summary}} - reply from the shop phone.',
   '["customer_label", "sender_phone", "message_summary"]'::jsonb,
   true)
on conflict (code, language) do nothing;

insert into public.automation_rules
  (code, name, description, trigger_event, channel, template_id,
   timing_offset_minutes, is_enabled)
select
  'a11_whatsapp_bot_handoff',
  'A11 WhatsApp bot handoff',
  'Tell the owner/desk that a WhatsApp customer needs a person, with their message summary.',
  'whatsapp.bot_handoff',
  'whatsapp'::public.message_channel,
  t.id,
  0,
  true
from public.message_templates t
where t.code = 'a11_whatsapp_bot_handoff' and t.language = 'en'
on conflict (code) do nothing;
