# Backlog

Small changes only; deferred work goes here instead of being stuffed into the current phase.

## Deferred from Phase 1

- Hosting provider decision (must permit commercial use; check current plan limits) - Phase 8.
- Real logo and shop photos with consent; docs/SHOP.md currently says to use random ones. No invented photos will be used; clearly marked placeholders only - Phase 2 / when the owner supplies assets.
- Custom domain - Phase 8.
- Tamil translation of interface text (keep text in a message catalogue now, translate later) - Phase 2+.
- Hosted Supabase project; Phase 1 develops against the local Supabase stack (Docker).
- Initialize the git repository and push to GitHub so CI runs (developer step).

## Deferred from the Phase 1 review (T8)

- Append-only triggers on loyalty_ledger/audit_log block UPDATE/DELETE but not TRUNCATE; add a BEFORE TRUNCATE trigger as defence in depth - later.
- Audit actor history: audit_log.actor_staff_id is ON DELETE SET NULL and actor_auth_user_id has no FK (arguably on purpose). Decide RESTRICT or a denormalised actor name in Phase 6.
- delivery_events.provider_event_id is nullable unique, so events without a provider id are not deduplicated; the Phase 5 webhook handler must require a provider event id or dedupe on another key.
- No idempotency key on appointment creation: the exclusion constraint prevents double-booking, but a retried confirm cannot return the original booking - Phase 3.
- Coupon redemption has no linkage from appointments/payments, so redemption_count cannot be derived - Phase 7.
- Future customer-facing RLS: own payments, own walk-in position, waitlist insert, public staff_services and published feedback - Phases 2-4.
- DPDP deletion: appointments.customer_id is ON DELETE RESTRICT, so "delete my data" needs an anonymise/retention decision - Phase 6/8.
- consents_state_dates does not require granted_at when granted; minor schema polish.

## Deferred from Phase 2 verification (T8a)

- Public Barbers directory lists every active staff row, including seeded Demo Owner/Demo Receptionist. Deciding who is bookable probably needs an explicit flag on staff (a role filter would hide owner-barbers) - Phase 3, together with "any barber" assignment.
- Policy drafts contain owner/legal placeholders; production hides the markers and shows "policy being updated", but the real rules (late cancellation, no-show, refund timing, retention, liability) need owner/legal input.
- Gallery is listed in the sitemap while empty; revisit when gallery content exists.
- No Open Graph image until real shop photos exist.
