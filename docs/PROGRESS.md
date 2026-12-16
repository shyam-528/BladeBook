# Progress

Current phase: Phase 5 - Automation engine (in progress, paused after T1 at the developer's request)

## Phase 4 plan

T1 payment domain + PaymentProvider interface (fake + Razorpay adapter), T2 payment flows (deposit/full payment, payment links), T3 Razorpay webhook (signature, de-duplication, duplicate/forged/late), T4 refunds/receipts + A12/A13 outbox, T5 daily reconciliation, T6 tester + reviewer. Owner: backend (tests by tester).
Acceptance: duplicate, forged and late webhooks are handled; no booking is marked paid from the browser.

Assumptions: no Razorpay test keys are configured yet, so a deterministic fake provider drives dev and tests while the Razorpay adapter activates when keys exist; GST invoices are out (shop not registered); "Pay at shop" stays the default unless a deposit is due; card/UPI credentials are never stored.

## Phase 4 tasks

- T1: Payment domain and provider abstraction - done. Pure amount/transition/refund/receipt rules; PaymentProvider interface; deterministic fake; REST Razorpay adapter with HMAC signature checks (raw body, constant-time); provider selection fails closed in production without keys; 813 tests.
- T2: Payment flows and payment links - done. payments data layer (single guarded status writer), idempotent initiation with provider links, held-until-paid confirm (deposit via A8 or prepay; default pay-at-shop confirms as before), payment API + read-only callback check, migration `20261215100000_payment_links_policy.sql`; 870 tests.
- T3: Razorpay webhook - done. Raw-body signature verification (forged/tampered -> 401, no writes), event de-dup via webhook_events, payment.captured/payment_link.paid settlement with late-payment auto-refund, payment.failed, refund.created/processed/failed, A12/A13 outbox rows (rules seeded disabled), migration `20261215110000_payment_automation_reference.sql`, SQL suite `phase4_t3_webhooks.sql`; 912 tests.

- T4: Refunds, receipts and A12/A13 - done. Durable pending-refund intent before the provider call, partial refunds accumulate, refund on free-window cancellation only, receipt builder (non-GST) + authenticated JSON/HTML endpoint, richer A12/A13 payloads; 941 tests.
- T5: Daily reconciliation - done. Provider list operations with pagination, pure classifier (matched / amount / status mismatch / missing locally / missing remotely), audit-stored report with replay, secret-protected POST /api/v1/jobs/reconcile-payments; 989 tests.
- T6a: Tester verification - PASS against the real stack (`tests/phase4-acceptance/run.mjs`, 59/59): forged webhooks 401 with zero writes; duplicate settles once (one A12); late payment refunds exactly once (one A13); 26 route files audited - only the webhook settles; receipts/refunds/reconciliation checks pass; 989 unit tests, 46 e2e, all SQL suites, 50-request booking regression clean. Found: alternatives on a late payment are computed but dropped.
- T6b: Reviewer pass - done, no blockers. Fix round: A13 carries up to 3 alternative slots for late payments, refund failures after a cancel are audited (payments.refund_failed), settlement conflict branch pinned to captured/partially_refunded only.
- Final lead checks: pnpm lint PASS, pnpm typecheck PASS, pnpm test PASS (993 tests), pnpm build PASS (35 pages, 27 API routes).

## Phase 5 - Automation engine (in progress)

Plan: T1 outbox worker + scheduler, T2 templates/channel adapters/consent, T3 A1-A4, T4 A6/A7/A9/A10/A22, T5 template text file, T6 fake-clock verification, T7 review.
Acceptance: with a fake clock every trigger fires once at the right time; cancelled appointments send no reminders.

- T1: Outbox worker and scheduler entrypoint - done. Claim RPC (FOR UPDATE SKIP LOCKED, lease), at-most-once via send_started_at + idempotency key, just-before-send status/consent checks, quiet hours + monthly cap for marketing, retries with backoff then dead-letter, delivery log, POST /api/v1/jobs/run (secret, constant-time, rate-limited), guarded pg_cron block (skipped locally without pg_cron/pg_net). Migration `20261216100000_outbox_worker.sql`, SQL suite `phase5_t1_outbox_worker.sql`; 1063 tests.

Paused after T1: remaining T2-T7. Open question: max_attempts is the total attempt budget (schema default 3 = one send + two retries) - confirm or set 4 for three retries.

## Next

Wait for the developer, then continue Phase 5 with T2.

Known caveats: Razorpay test-mode verification still pending real keys; payment.failed terminal-state open question; A26 alert undefined; see docs/BACKLOG.md.
Open question for the developer: `payment.failed -> payment.captured` for the same payment (documented by Razorpay) is ignored by the domain because `failed` is terminal - should `failed` become non-terminal? Recorded in docs/BACKLOG.md.

## Previous phases

### Phase 1 - COMPLETE (approved)
Foundation and design: UX journeys/wireframes, scaffold + tokens + components + CI + health endpoint, 30-table schema with RLS and no_double_booking, guarded seed data, ER diagram. Tester + reviewer passed.

### Phase 2 - COMPLETE (approved)
Public website: layout shell, Home, Services, Barbers, Gallery, Contact, policy drafts, local SEO. Lighthouse mobile Perf 90-100, A11y 96-100, SEO 100.

### Phase 3 - COMPLETE (approved)
Booking engine: slot engine, availability/holds/any-barber, OTP/confirm/status flow, reschedule/cancel/A5/A8, waitlist/walk-in queue, catalogue/session APIs, real-DB 50-request concurrency test (12/12 clean after hardening), customer booking UI (Book, My bookings, Queue). 738 tests, build green.

## Notes

- Environment: Node 26 local, Node 22 in CI, pnpm 12.26.0, Docker for local Supabase.
- Deferred items: docs/BACKLOG.md. Handoff: docs/HANDOFF.md. Owner questions: docs/UX-JOURNEYS.md §9.
