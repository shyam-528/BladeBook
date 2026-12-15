-- Phase 4 T2: hosted payment link columns and the prepay policy switch.
--
-- 1. payments already has row-level security with receptionist/owner policies
--    (20261209090700_rls_policies.sql); adding columns does not change them.
--    The new columns keep what the provider returned when a link was created:
--    its id, the hosted URL and the raw provider status. No card, UPI or other
--    credential is ever stored (docs/SPEC.md section 2 rule 6); the payment id,
--    order id and link id are opaque references.
--
-- 2. prepay_required is the "collect the full price before confirming" policy.
--    It is false by default because docs/SHOP.md says "Pay at shop": until the
--    owner turns it on, only the A8 deposit (after 2 no-shows in 90 days) can
--    force a payment before confirmation.

alter table public.payments
  add column provider_link_id text,
  add column provider_link_url text,
  add column provider_status text;

create index payments_provider_link_idx on public.payments (provider_link_id);

insert into public.settings (key, value, description)
values (
  'prepay_required',
  'false'::jsonb,
  'Collect the full price before confirming a booking'
)
on conflict (key) do nothing;
