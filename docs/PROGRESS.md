# Progress

Current phase: Phase 4 - Payments (in progress, approved)

## Phase 4 plan

T1 payment domain + PaymentProvider interface (fake + Razorpay adapter), T2 payment flows (deposit/full payment, payment links), T3 Razorpay webhook (signature, de-duplication, duplicate/forged/late), T4 refunds/receipts + A12/A13 outbox, T5 daily reconciliation, T6 tester + reviewer. Owner: backend (tests by tester).
Acceptance: duplicate, forged and late webhooks are handled; no booking is marked paid from the browser.

Assumptions: no Razorpay test keys are configured yet, so a deterministic fake provider drives dev and tests while the Razorpay adapter activates when keys exist; GST invoices are out (shop not registered); "Pay at shop" stays the default unless a deposit is due; card/UPI credentials are never stored.

## Phase 4 tasks

- T1: Payment domain and provider abstraction - done. Pure amount/transition/refund/receipt rules; PaymentProvider interface; deterministic fake; REST Razorpay adapter with HMAC signature checks (raw body, constant-time); provider selection fails closed in production without keys; 813 tests.
- T2: Payment flows and payment links - done. payments data layer (single guarded status writer), idempotent initiation with provider links, held-until-paid confirm (deposit via A8 or prepay; default pay-at-shop confirms as before), payment API + read-only callback check, migration `20261215100000_payment_links_policy.sql`; 870 tests.
- T3: Razorpay webhook - done. Raw-body signature verification (forged/tampered -> 401, no writes), event de-dup via webhook_events, payment.captured/payment_link.paid settlement with late-payment auto-refund, payment.failed, refund.created/processed/failed, A12/A13 outbox rows (rules seeded disabled), migration `20261215110000_payment_automation_reference.sql`, SQL suite `phase4_t3_webhooks.sql`; 912 tests.

## Paused after T3 (developer request)

Remaining Phase 4 tasks: T4 refunds/receipts, T5 daily reconciliation, T6 tester + reviewer, final checks.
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
