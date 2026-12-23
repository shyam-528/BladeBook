# BladeBook - full project handoff

Last updated: 2026-12-23. Written at the end of Phase 6 for continuation on another machine or in a fresh session.

## 1. Status overview

Eight phases are defined in `docs/PHASES.md`.

| Phase | Name | Status |
|---|---|---|
| 1 | Foundation and design | COMPLETE, approved |
| 2 | Public website | COMPLETE, approved |
| 3 | Booking engine | COMPLETE, approved |
| 4 | Payments | COMPLETE, approved |
| 5 | Automation engine and booking messages | COMPLETE (extra hardening deferred - see §8) |
| 6 | Admin dashboard | COMPLETE, waiting for final approval |
| 7 | Retention, bot and operations | NOT STARTED |
| 8 | Testing and launch | NOT STARTED |

Latest verified state (lead-run): `pnpm lint`, `pnpm typecheck`, `pnpm test` (2129 passed, 16 gated integration tests skipped) and `pnpm build` all pass. Phase 6 tester run: owner full-day journey, permission matrix and all 11 SQL suites pass; e2e 49 passed (4 flaky-on-retry), 1 skipped.

## 2. Product context

BladeBook is a mobile-first barber shop website: storefront, booking engine and automation engine. Shop facts live only in `docs/SHOP.md` (HoneyGlow, CNR School opposite, Walajapet, Ranipet; phone 9538329732; 7 AM-8 PM; Tuesday closed; pay at shop; no GST registration) and are mirrored in `apps/web/lib/shop.ts` as the single source of truth. Hard rules are in `AGENTS.md` and `docs/SPEC.md` §2 - notably: the database rejects overlapping appointments, the server is the source of truth, no fabricated content, consent-first messaging, idempotent automations, payments only via signature-verified webhooks, no secrets in the repo.

## 3. Repository and stack

- Next.js 16 App Router, strict TypeScript, Tailwind 4, shadcn-style components, Zod, pnpm workspace (`apps/web`), Vitest + Testing Library, Playwright.
- Supabase: PostgreSQL, Auth (staff email/password; customers use OTP sessions), RLS, SQL migrations in `supabase/migrations/` (29 migrations).
- Razorpay behind a `PaymentProvider` interface; WhatsApp Cloud API and Resend behind a `Notifier` interface (fake notifier in development).
- Jobs: `notification_outbox` + a protected `POST /api/v1/jobs/run` worker; pg_cron wiring is guarded and skipped locally (pg_cron/pg_net absent).
- Repo: https://github.com/shyam-528/BladeBook

## 4. Phase-by-phase history

### Phase 1 - Foundation and design
- `docs/UX-JOURNEYS.md`: customer/barber/owner journeys and ASCII wireframes for every public page and admin area, states, accessibility, assumptions, owner questions.
- Scaffold: pnpm workspace, Next.js, strict TS, Tailwind 4, base components, design tokens (SPEC palette, DM Serif Display/DM Sans, Tamil fallback, 8 px grid, reduced motion), typed message catalogue, health endpoint, GitHub Actions CI.
- Database: 30 tables across all SPEC §5 groups, RLS on every table, least-privilege grants, the exact `no_double_booking` GiST exclusion constraint, status-flow triggers, append-only `loyalty_ledger`/`audit_log`, SPEC §6 settings defaults.
- `docs/ER-DIAGRAM.md` generated from the live schema.
- Synthetic seed data with a three-layer production guard.
- Tester + reviewer passed; extra DB tests added (slot release, buffer, append-only).

### Phase 2 - Public website
- Storefront shell (header, footer, fixed mobile bar), Home, Services, Barbers, Gallery, Contact, policy drafts, local SEO (metadata template, HairSalon JSON-LD with real facts only, sitemap, robots).
- Content read from the database through an anon-key server client; placeholders hidden in production; no invented reviews/photos/statistics.
- Lighthouse mobile: Perf 90-100, A11y 96-100, SEO 100, LCP under 1.1 s on the measured routes.
- Fixes: hero contrast, 44 px touch targets, production policy markers, CLS reservation.

### Phase 3 - Booking engine
- Pure slot engine (`lib/domain/slots.ts`), availability API, 5-minute holds, any-barber assignment (earliest slot, ties by fewest bookings), OTP (hashed, expiring, attempt-limited), confirm (idempotent, re-checks the hold), reschedule/cancel, hold-expiry sweep, no-show deposit policy (flag only), waitlist and walk-in queue with real-duration estimates.
- Public catalogue and OTP-verified customer session APIs (HMAC-signed, 60 min).
- The 50-request concurrency test against the real database exposed 5xx storms under contention; fixed with an advisory-lock insert trigger, in-process single-flight, bounded retries and shared clients - now consistently one 201 + 49 SLOT_TAKEN.
- Customer booking UI: `/book` (3 steps, hold countdown), `/my-bookings` (session, reschedule/cancel, preferences), `/queue` + `/queue/display`.

### Phase 4 - Payments
- `PaymentProvider` interface with a deterministic fake and a Razorpay REST adapter; HMAC signature verification on the raw body.
- Payment flows and links; confirm can stay held until paid (deposit via A8 or prepay); default is pay at shop.
- Razorpay webhook: event de-duplication, settlement, late-payment auto-refund with alternatives, refund events, A12/A13 outbox rows.
- Refunds with durable intent before the provider call, partial accumulation, non-GST receipt endpoint.
- Daily reconciliation with a secret-protected job route.
- Real-stack acceptance 59/59: forged/duplicate/late webhooks and no browser-paid path verified.

### Phase 5 - Automation engine
- Outbox worker with `FOR UPDATE SKIP LOCKED` claiming, leases, at-most-once sending, just-before-send status/consent checks, quiet hours and marketing caps, retries with backoff, dead-lettering, delivery log.
- WhatsApp/Resend adapters, SMS stub, provider factory that fails closed in production.
- A1-A4 booking automations and the due-automation scan; A6/A7/A9/A10/A22.
- `docs/MESSAGE-TEMPLATES.md` for Meta approval.
- Fake-clock verification on a real DB: every trigger fires once at the right simulated time; cancelled appointments send nothing.
- Review fixes: consent capture for queue/waitlist, raw manage-token scrubbing, fail-closed missing rules, retry budget 1+3, A22 catch-up, queue consent checkbox.
- Transactional booking outbox (confirm/cancel/reschedule + outbox row in one Postgres transaction) and a healing sweep were added afterwards on developer request.

### Phase 6 - Admin dashboard
- Staff auth with Supabase Auth (@supabase/ssr cookie sessions), proxy guard, server-side role resolution through RLS, authoritative 36-row permission matrix (`lib/admin/permissions.ts`) enforced at access, service and action level.
- Today: per-barber timeline, guarded check-in/start/complete/no-show, phone booking (idempotent, server-priced, exclusion-constraint guarded), walk-in management.
- Manage: services (rupee input -> paise), staff + skills, working hours, time off (calls A10), holidays, coupons; gallery honestly "not available yet".
- Customers: search, detail, visit history, consent timestamps, no-show count, audited mobile reveal, owner-editable style notes.
- Automations: owner-only toggles, timing, template preview, staff-only test send, masked delivery/failure log.
- Money: role-aware day view, cash-up totals by method/barber (pure domain module), expenses, commission view, injection-safe CSV export.
- Insights: revenue, chair utilisation, repeat rate, no-show rate, peak hours with every formula shown and honest empty states.
- Audit log with a safe-detail allowlist, read-only settings view.
- Fixes after review: Money pagination (was silently truncated at 1000 rows), audit actor ids, audit payload minimisation, phone-booking idempotency, barber payment-state display, STOP wording, login throttling, public signup disabled, payments/refunds staff read-only.

## 5. Architecture map

- `apps/web/app/(site)/` - public pages, booking, my bookings, queue.
- `apps/web/app/admin/` - guarded dashboard (login, Today, Manage, Customers, Automations, Money, Insights, Audit, Settings).
- `apps/web/app/api/v1/` - public/customer/admin APIs, Razorpay webhook, job routes.
- `apps/web/lib/domain/` - pure logic: slots, assignment, policies, queue, payments, receipt, reconcile, insights, cashup.
- `apps/web/lib/automation/` - templates, consent, retry, keys, channels, rules, calendar, payload scrub.
- `apps/web/lib/integrations/` - payments, notifier, WhatsApp, email, SMS, HTTP.
- `apps/web/lib/server/` - services (auth, booking, holds, payments, queue, automations, admin areas).
- `apps/web/lib/data/` - typed Supabase access (session client for staff/customer, service role server-only).
- `supabase/migrations/` - schema; `supabase/tests/` - SQL invariants; `tests/phase3-acceptance/` and `tests/phase4-acceptance/` - real-stack scripts.

## 6. How to run and verify

```powershell
pnpm install
Copy-Item .env.example apps/web/.env.local   # fill from: pnpm exec supabase status
pnpm db:start
pnpm db:reset
pnpm db:seed
pnpm dev            # http://localhost:3000
pnpm lint; pnpm typecheck; pnpm test; pnpm test:e2e; pnpm build
```

- Demo admin logins (development only): `demo.owner@example.test`, `demo.receptionist@example.test`, `demo.barber.a@example.test`, password `demo-password-123`.
- Dev OTPs are shown in the dev UI and logged server-side; never in production.
- SQL suites: run each `supabase/tests/*.sql` via `docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1`.
- Gated integration suite: set `PHASE5_INTEGRATION=1` (plus Supabase env) after `db:reset`; 16 tests cover the fake-clock acceptance.
- Real-stack scripts: `node tests/phase3-acceptance/run.mjs` and `node tests/phase4-acceptance/run.mjs` against a running production server + local Supabase.

## 7. Left out / deferred processes

Living documents: `docs/BACKLOG.md` (all deferred items by phase) and `docs/DEFERRED-HARDENING.md` (the four post-Phase-5 hardening items parked on developer request).

Highlights still open before a real launch:
- Real external accounts: Razorpay test keys (no live provider call has ever been made), WhatsApp Business approval + `provider_template_name` values, Tamil templates, Resend sender, DLT SMS registration, hosting and domain.
- Inbound WhatsApp webhook and STOP ingestion (Phase 7) - marketing sending is gated until then.
- Captured-wins payment status, pending-refund retries, `/manage` page with OTP fallback, marketing fail-closed test, and `PHASE5_INTEGRATION` in CI (parked in `docs/DEFERRED-HARDENING.md`).
- Transactional outbox is done for confirm/cancel/reschedule; the paid-webhook path remains non-transactional by design (backstopped by replay dedupe, audit and the sweep).
- Cash/offline payment recording and close-day cash-up; admin add-walk-in; reschedule/cancel/collect from Today.
- Gallery table + storage; settings editing; staff creation and role assignment.
- DPDP data export/deletion flows; data-retention policy for stored webhook payloads.
- A12 "deposit due" message not enqueued; A10 is wired to Manage time off now.
- Two-instance phone-booking race needs a unique idempotency column on appointments.
- Time off excluded from insights utilisation; marketing monthly cap is not atomic; STOP claim in the consent page copy.

## 8. Open questions for the owner

From `docs/UX-JOURNEYS.md` §9 and phase reports:
- Shop hours 7 AM-8 PM vs Barber A's 9-6 shift; barber working days, breaks, lunch.
- Policy text: late cancellation, no-show fee, refund timing, data retention, liability, governing law.
- Deposit handling: ₹100 after 2 no-shows in 90 days - confirm.
- Real logo/photos, map pin, domain.
- Customer name required at booking? Hide Gallery nav while empty?
- Which payment methods the shop accepts; commission rule precedence; whether receptionists may enter expenses.
- Whether `payment.failed` should be non-terminal when a later `payment.captured` arrives.
- Approve final WhatsApp template wording, Tamil versions and Meta template names.

## 9. How to continue

Next phases from `docs/PHASES.md`:
- Phase 7: Loyalty, referral, coupons, inventory, reports, the WhatsApp booking bot (A11), marketing automations (A15-A21, A23-A26), STOP handling, quiet hours/caps.
- Phase 8: Security review (OWASP), load test, production keys/domain/monitoring/backups + restore drill, runbook, staff guide, launch checklist, soft launch.

Resume prompt for a new session:

> Read AGENTS.md, docs/PROGRESS.md, docs/HANDOFF.md and docs/PROJECT-HANDOFF.md. Phase 6 is complete and awaiting approval. If I approve it, start Phase 7 (retention, bot and operations) from docs/PHASES.md. Keep one writing subagent at a time and stop for approval at the end of each phase.
