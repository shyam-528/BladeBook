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
- ~~No idempotency key on appointment creation~~ - resolved in Phase 3: confirm is idempotent via the unique hashed manage token and returns the original booking on retry.
- Coupon redemption has no linkage from appointments/payments, so redemption_count cannot be derived - Phase 7.
- Future customer-facing RLS: own payments, own walk-in position, waitlist insert, public staff_services and published feedback - Phases 2-4.
- DPDP deletion: appointments.customer_id is ON DELETE RESTRICT, so "delete my data" needs an anonymise/retention decision - Phase 6/8.
- consents_state_dates does not require granted_at when granted; minor schema polish.

## Deferred from Phase 2 verification (T8a)

- ~~Deciding who is bookable in the public staff directory~~ - resolved 2026-12-11 with `staff.is_bookable` (an owner may also cut hair, so a role filter was rejected).
- Policy drafts contain owner/legal placeholders; production hides the markers and shows "policy being updated", but the real rules (late cancellation, no-show, refund timing, retention, liability) need owner/legal input.
- ~~Gallery listed in the sitemap while empty~~ - fixed 2026-12-11: /gallery is excluded until items exist.
- No Open Graph image until real shop photos exist.

## Deferred from Phase 3 (booking engine)

- Purge old otp_codes and rate_limit_events rows - needs the Phase 5 job runner.
- incrementOtpAttempts is optimistic: concurrent wrong guesses can undercount by one (bounded by rate limits) - revisit in Phase 5.
- `server-only` package: the admin client guard is a runtime throw; add the package later for a build-time guarantee.
- Confirm currently requires `mobile` in the body and defaults the customer name to "Customer"; revisit when the T9 booking UI is built.
- Rate limiting trusts X-Forwarded-For; the hosting proxy must overwrite it (Phase 8).

## Deferred from Phase 4 (payments)

- `payment.failed` is terminal in the domain, but Razorpay documents a later `payment.captured` for the same payment; decide whether `failed` should be non-terminal (product decision).
- Real Razorpay test-mode verification once test keys exist (all current tests use the deterministic fake provider).
- ~~Partial refund accumulation~~ - done in T4: refunds accumulate and are clamped to the paid amount.
- Payment status transitions are guarded in the app only, not by a DB trigger.
- A26 has no alert definition or recipient; reconciliation records `not_configured`/`skipped` and the audit report is the alert trail until Phase 7.
- A12 `receiptPath` needs a token to open; the receipt object is embedded in the payload as a mitigation.
- Pending refunds have no background retry (only a webhook or a repeated cancel completes them) and are skipped by reconciliation.
- A refund created one day and processed the next can raise a false `missing_remotely` in the next day's report.
- `enqueueForRule` ignores `rule.isEnabled`; Phase 5's worker must re-check before sending.
- A12 only enqueues the receipt half; the "deposit due" payment-link message is not queued.
- Webhook body has no size cap and the stored payload has no retention policy (DPDP) - harden later.
- Latent `payment_method` enum mismatch in `transitionPaymentStatus` (no caller passes it today).
