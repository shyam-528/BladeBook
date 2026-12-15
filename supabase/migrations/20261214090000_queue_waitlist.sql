-- Phase 3 T5: walk-in queue and waitlist tokens, plus the database guard
-- that keeps one active place in line per person.
--
-- Applied migrations are never edited. This file:
--   1. adds an access-token hash to walkin_queue (the raw token is shown to
--      the customer once and stored only as a SHA-256 digest, like a
--      booking's manage token);
--   2. adds a claim-token hash to waitlist (the A6 offer is claimed with it);
--   3. enforces at most one active queue entry per mobile and per customer,
--      which is the idempotency signal for joining twice;
--   4. adds the 15-minute waitlist claim setting.
--
-- Row-level security is already enabled on both tables and their existing
-- policies cover the new columns. Neither table is granted to anon, and the
-- public queue endpoints go through the service role and strip personal data.

-- ---------------------------------------------------------------------------
-- 1. Walk-in access tokens.
-- ---------------------------------------------------------------------------

alter table public.walkin_queue
  add column access_token_hash text not null
    default encode(extensions.gen_random_bytes(32), 'hex');

alter table public.walkin_queue
  add constraint walkin_queue_access_token_hash_key unique (access_token_hash);

comment on column public.walkin_queue.access_token_hash is
  'SHA-256 hex digest of the queue access token. The raw token is returned when the customer joins and never stored.';

-- One active place per person. A duplicate join is answered with the existing
-- entry instead of a second row; the indexes also close the concurrent-join
-- race that an application-level select cannot.
create unique index walkin_queue_active_mobile_key
  on public.walkin_queue (guest_mobile)
  where status in ('waiting', 'called', 'in_service') and guest_mobile is not null;

create unique index walkin_queue_active_customer_key
  on public.walkin_queue (customer_id)
  where status in ('waiting', 'called', 'in_service') and customer_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Waitlist claim tokens.
-- ---------------------------------------------------------------------------

alter table public.waitlist
  add column claim_token_hash text not null
    default encode(extensions.gen_random_bytes(32), 'hex');

alter table public.waitlist
  add constraint waitlist_claim_token_hash_key unique (claim_token_hash);

comment on column public.waitlist.claim_token_hash is
  'SHA-256 hex digest of the waitlist claim token. The raw token is shown when joining; the 15-minute offer is claimed with it.';

-- The cleanup sweep looks for offered rows past their expiry.
create index waitlist_offer_expiry_idx
  on public.waitlist (offer_expires_at)
  where status = 'offered';

-- ---------------------------------------------------------------------------
-- 3. Settings: the developer decision is a 15-minute claim window.
-- ---------------------------------------------------------------------------

insert into public.settings (key, value, description)
values
  (
    'waitlist_claim_minutes',
    '15'::jsonb,
    'How long a waitlist offer holds the freed slot, in minutes'
  )
on conflict (key) do nothing;
