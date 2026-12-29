# Backlog

Small changes only; deferred work goes here instead of being stuffed into the current phase.

## Phase 8 - Local-only decision

- Track the ten HoneyGlow improvements in [the Phase 8 sequence](PHASES.md#honeyglow-local-improvement-sequence). Work through one group at a time. 8A through 8C are implemented locally. 8D is next after approval.
- 8C offers a call link when no openings are available. A public waitlist sign-up covering all services in a single visit still needs a flow and consent review. The current waitlist supports individual services.

- Measure performance on the intended host. Three local production Lighthouse mobile runs scored 86, 100 and 99, so verify consistency before launch.
- No approved production OTP sender. Implement a provider-backed, purpose-specific delivery path with approved templates, delivery failure tests and verified privacy controls. Until then, keep the production OTP and readiness 503 responses. Development fake codes continue to work.
- Verify CI when the developer pushes. The previous [8A GitHub run](https://github.com/shyam-528/BladeBook/actions/runs/51532058643) reported React effect and ref lint failures on Linux despite passing local Windows lint. Hosted deployment, real payment test mode, proxy configuration, alerts, hosted backup and restore, staff rehearsal and a customer pilot are outstanding. See [launch gates](LAUNCH.md) and [runbook](RUNBOOK.md).
- Review dependency and action updates, script policy, payload retention, purge scheduling and concurrent OTP attempt accounting before release. Do not enable online payments until payment ordering, refund retries and operational settlement are resolved.

## Deferred from Phase 1

- Hosting provider decision (must permit commercial use; check current plan limits) - Phase 8.
- Real logo and shop photos with consent; docs/SHOP.md currently says to use random ones. No invented photos will be used; clearly marked placeholders only - Phase 2 / when the owner supplies assets.
- Custom domain - Phase 8.
- The customer interface supports English and Tamil as of 8B. Review the translations with a Tamil-speaking shop representative before release, especially consent and policy text. Staff tools, external templates and translations of new owner-written content remain separate.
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
- Phase 8 added a 1 MiB webhook body limit. Stored payloads still need an approved retention policy.
- Latent `payment_method` enum mismatch in `transitionPaymentStatus` (no caller passes it today).

## Deferred from Phase 5 (automation engine)

- Transactional outbox: enqueue writes are separate REST requests from booking writes. Dedupe keys and replay paths prevent duplicates, but a crash between writes can still lose a notice; implement the SPEC §8 DB-function/RPC approach later.
- A10 has an automation service but no time-off write path yet; Phase 6 time-off management must call it after insert (rules currently disabled).
- A22 uses shop opening rather than each barber's shift start; decide whether per-barber timing is wanted.
- Scheduler purge sweeps for expired holds/offers and old OTP/rate-limit rows are not built.
- Worker rechecks appointment status/consent before send, but not queue-entry status, hold claim expiry, or A22 snapshot freshness in every case.
- Real WhatsApp sends still need approved Meta `provider_template_name` values, Tamil templates, and a real domain for links; see docs/MESSAGE-TEMPLATES.md.
- A12 receipt payload includes a full receipt object and a path that still needs token/session access; A13 customer text currently exposes internal UUID references.
- Dead production helpers found by review (`lib/server/templates.ts`, `listDeliveryEvents`, `createUnconfiguredSmsNotifier`) should be wired into Phase 6 or removed.
- Pending refunds have no background retry and can be skipped by reconciliation; a refund created one day and processed the next can produce a false `missing_remotely` in the next report.

## Deferred from Phase 6 (admin dashboard)

- Settings is read-only; UX §6.7 expects editing shop facts, booking rules, staff accounts and roles.
- Manage cannot create staff, assign roles or manage the gallery (no gallery table); gallery needs a table + Storage bucket.
- Money has no close-day/lock/reopen and no refund or cash-payment recording action, so pay-at-shop balances cannot be cleared; today's admin is read-only for payments.
- 8A added rescheduling and cancellation for upcoming confirmed bookings. Collect payment remains in 8D. Walk-ins are added from the public queue page.
- Chair utilisation ignores time off, so barbers on leave look under-utilised.
- No Phase 6 SQL suite for automations/audit/settings/payments RLS (covered by the Phase 1 suite + e2e permission spec).
- Owner-day e2e opens each area but does not complete a Manage write or Automation toggle against the real stack.
- `home.spec` has a pre-existing dev/prod mismatch (Gallery teaser is intentionally null in production); several public specs flake on cold compiles.
- Barber Today payment state is hidden rather than wrong after the fix round (see PROGRESS).

## Phase 7 follow-up

- Let the website adopt an A11 hold from the WhatsApp booking flow. The bot can hold a slot, but the booking page still starts its own flow.
- Confirm reward and referral values, review URL, win-back coupon, festival greeting and developer alert recipient with the owner before enabling those rules. A19 supports festival greetings only.
- A23 uses the fake calendar in development. Google Calendar remains a stub. A26 covers outbox and webhook failures. Backup monitoring needs the Phase 8 backup and restore setup.
- Inventory movements track units only. A stock sale does not create a payment or settle an appointment. Reports use stored payment and refund records.
