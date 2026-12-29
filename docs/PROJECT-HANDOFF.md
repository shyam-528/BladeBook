# BladeBook - full project handoff

Last updated 2026-12-29. [Resume Phase 8C](HANDOFF-8C.md). See `docs/PROGRESS.md` for the current phase and verification results.

## 1. Status overview

Eight phases are defined in `docs/PHASES.md`.

| Phase | Name | Status |
|---|---|---|
| 1 | Foundation and design | COMPLETE, approved |
| 2 | Public website | COMPLETE, approved |
| 3 | Booking engine | COMPLETE, approved |
| 4 | Payments | COMPLETE, approved |
| 5 | Automation engine and booking messages | COMPLETE (extra hardening deferred - see §8) |
| 6 | Admin dashboard | COMPLETE |
| 7 | Retention, bot and operations | Approved, known gaps in BACKLOG.md |
| 8 | Testing and launch | 8B approved, 8C ready for local review. Production and pilot on hold. |

The automated checks used a separate local Supabase project. The developer's original database has all 35 migrations and the existing demo fixtures. For this workspace, start Docker Desktop, run `pnpm db:start` and then `pnpm dev`. Skip the reset and seed steps.

## 2. Product context

BladeBook is a mobile-first barber shop website: storefront, booking engine and automation engine. Shop facts live only in `docs/SHOP.md` (HoneyGlow, CNR School opposite, Walajapet, Ranipet; phone 9538329732; 7 AM-8 PM; Tuesday closed; pay at shop; no GST registration) and are mirrored in `apps/web/lib/shop.ts` as the single source of truth. Hard rules are in `AGENTS.md` and `docs/SPEC.md` §2 - notably: the database rejects overlapping appointments, the server is the source of truth, no fabricated content, consent-first messaging, idempotent automations, payments only via signature-verified webhooks, no secrets in the repo.

## 3. Repository and stack

- Next.js 16 App Router, strict TypeScript, Tailwind 4, shadcn-style components, Zod, pnpm workspace (`apps/web`), Vitest + Testing Library, Playwright.
- Supabase uses PostgreSQL, Auth (staff email/password and customer OTP sessions), RLS and 34 migrations in `supabase/migrations/`.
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

### Phase 7 - Retention, bot and operations
- Inbound WhatsApp, STOP, booking bot, loyalty and referrals, coupon redemption, feedback and marketing automations.
- Daily cash-up, weekly reports, stock alerts, calendar adapter and system watch. The Google adapter is a stub. Backup checks and the handoff of a bot hold to the booking page remain open.
- Owner-only inventory and reports are under Manage and Insights. Stock movements use an atomic ledger write. The worker checks marketing consent, quiet hours and the monthly cap again when reserving a send.

### Phase 8 - Local verification in progress

The developer chose to stay local and confirmed there is no approved OTP provider. [Launch evidence](LAUNCH.md) covers the security review, slot race, browser flows, payment checks, mobile Lighthouse results and outstanding risks. [Operations](RUNBOOK.md) covers recovery and [the staff guide](STAFF-GUIDE.md) covers rehearsal. Production OTP and readiness now fail closed. All automated database writes used a disposable project, which has been removed.

### Phase 8A - Walk-in entry and appointment changes

The homepage queue action now opens `/queue`. The desk can view the next 30 days from `/admin`, move an upcoming confirmed appointment with the same barber, or confirm a cancellation. The desk reuses booking and refund rules. Migration `20261228090000_desk_booking_changes.sql` adds a restricted transaction that checks staff access and the original chair and start under lock, then commits the booking, change notices and staff audit together. No demo reset or seed was needed.

### Phase 8B - Storefront and language

Review the storefront at 360 px and on desktop. The header changes between English and Tamil without navigating away from an active booking. The local preference is stored under `honeyglow.language`. English is used for the initial HTML, search metadata and staff screens. Unknown owner-supplied content is displayed verbatim. The original barber chair artwork has been superseded by the requested storefront update. No gallery photos or customer reviews were invented.

The Tamil catalogue lives in `apps/web/lib/messages/ta.ts`. The public layout uses `components/site/customer-page.tsx` to mount the language provider from `lib/messages/customer.tsx`. Do not move route detection into the root layout because it breaks static generation. Server reads are in `components/site/catalogue-sections.tsx`. Test with `e2e/language.spec.ts` against a separate seeded test project. No reset or migration is needed for 8B.

### Phase 8C - Live openings, combined visits and repeat booking

`GET /api/v1/availability/next` takes a service ID or slug, optional comma-separated `extra` service IDs and optional `staff`. The server searches up to 30 local dates, ending earlier when it finds a time. The response includes the combined quote, eligible staff IDs, time zone and earliest opening or null. The storefront checks again each visible minute and when the tab becomes visible. Service and barber cards show a preview only. The calendar uses the same parameters plus its date.

`POST /api/v1/holds` keeps `serviceId` and accepts an optional array of `additionalServices`. Each selection allows up to ten distinct services, one of each. The server resolves active published rows, checks every skill, adds the durations and prices and applies one cleanup buffer. The appointment exclusion constraint still protects the full interval. A single insert saves every service snapshot. Failed snapshot writes trigger hold cleanup. Fresh confirmation rechecks the snapshot, staff and slot before payment or confirmation. Replays of already confirmed bookings and pending payment links keep their existing handling.

History passes only public service and staff IDs and a repeat flag to `/book`. No old booking ID, price, time, consent, discount, session or payment details are copied. If any service cannot be matched, the customer chooses again. An unavailable barber falls back to any eligible barber with a notice. Reschedules use booked durations and prices and require every service. No migration or demo refresh is required.

Run `e2e/booking.spec.ts` against a disposable seeded project. The single and combined scenarios share the normal three fake OTP requests per IP per hour. A full rerun needs fresh test fixtures or the next rate-limit window. The admin day test can add working hours on the weekly day off in the disposable project.

### Storefront reference update

All 12 local service cards, the homepage appointment panel and the price list use the same published catalogue. Service durations and slot times appear in booking. See [local demo services](#local-demo-services).

The [Gallery](http://127.0.0.1:3000/gallery) carousel in `apps/web/components/gallery/style-gallery.tsx` is an original implementation based on the last recording. It uses the local Pexels photos listed below with sample labels. The client work gallery still requires consent. The arrow buttons, keyboard, swipe and progress controls change the selected image. Selecting the center opens a larger view. Escape returns focus to the selected photo.

Both [React Bits registries](https://pro.reactbits.dev/docs/installation) are configured in `apps/web/components.json` with the `REACTBITS_LICENSE_KEY` placeholder. The official CLI could not install the licensed component without this variable. The custom gallery has no dependency on it. For a future licensed installation, configure the key locally in the web app and run `npx shadcn@latest add @reactbits-starter/skewed-carousel-tw` from `apps/web`. Keep credentials out of Git.

The second recording guides the Services page. The photo header and dark booking banner use existing local images. The grid shows up to four published services per row. The public Barbers navigation and profiles have been removed. Old links redirect to Services. Customers can still choose a qualified barber during booking.

The developer provided a screen recording of a barbershop theme. The public site now has a sticky charcoal header, a three-slide hero with arrow keys, buttons and swipe, a photo collage, service cards, a split appointment panel, price lists, a return-to-top control and a contact footer. The public stylesheet is `apps/web/app/(site)/storefront.css`. The Prata Latin font and its SIL Open Font License are in `apps/web/app/(site)/fonts`. Tamil retains its existing typeface. Reduced motion disables the entry effects.

The appointment form passes only a public service ID, an optional barber ID and the shop-local date of the next opening. The calendar requests availability again. A stale date or missing selection returns to service review. No customer details, hold, payment or consent are created by the shortcut. Staff tools, data schema and server pricing rules are unchanged.

The images in `apps/web/public/barber` illustrate barbering techniques and equipment. They are separate from HoneyGlow’s portfolio, staff records, customer reviews and structured data. Never represent these images as the shop or its work. See the [Pexels license](https://www.pexels.com/license/). The footer credits the image source.

| Decorative file | Pexels original |
|---|---|
| `cut.jpg` | [Photo 7518761](https://images.pexels.com/photos/7518761/pexels-photo-7518761.jpeg) |
| `beard.jpg` | [Photo 3998417](https://images.pexels.com/photos/3998417/pexels-photo-3998417.jpeg) |
| `finish.jpg` | [Photo 7518763](https://images.pexels.com/photos/7518763/pexels-photo-7518763.jpeg) |
| `brush.jpg` | [Photo 1319459](https://images.pexels.com/photos/1319459/pexels-photo-1319459.jpeg) |
| `profile.jpg` | [Photo 3998415](https://images.pexels.com/photos/3998415/pexels-photo-3998415.jpeg) |
| `detail.jpg` | [Photo 1805600](https://images.pexels.com/photos/1805600/pexels-photo-1805600.jpeg) |
| `chair.jpg` | [Photo 3998421](https://images.pexels.com/photos/3998421/pexels-photo-3998421.jpeg) |
| `scissors.jpg` | [Photo 1319460](https://images.pexels.com/photos/1319460/pexels-photo-1319460.jpeg) |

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

Use the reset and seed commands below only for a disposable local setup. For an existing local stack, start Docker Desktop, run `pnpm db:start`, check `pnpm exec supabase migration list --local` and apply pending migrations with `pnpm exec supabase migration up --local`. Preserve the existing environment file and data.

```powershell
pnpm install
Copy-Item .env.example apps/web/.env.local   # fill from: pnpm exec supabase status
pnpm db:start
pnpm db:reset
pnpm db:seed
pnpm dev            # http://localhost:3000
```

### Local demo accounts

Open [admin sign-in](http://127.0.0.1:3000/admin/login) and use the owner account below for full dashboard access. [Inventory](http://127.0.0.1:3000/admin/manage/inventory) is under Manage and [Shop reports](http://127.0.0.1:3000/admin/insights/reports) is under Insights. The receptionist and barber accounts have restricted access. These accounts are for local demo data only.

- Demo admin logins (development only): `demo.owner@example.test`, `demo.receptionist@example.test`, `demo.barber.a@example.test`, password `demo-password-123`.
- Development OTPs are shown in the local UI only. The notifier omits the code from logs. Production OTP requires an approved delivery adapter.

### Verification

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` from the repository root. For browser tests against a seeded test stack, run `pnpm --filter web exec playwright test --workers=1 --timeout=90000` to limit memory use.

- SQL suites: run each `supabase/tests/*.sql` via `docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1`.
- The 17 gated integration tests need a fresh, unseeded local test database. In PowerShell from `apps/web`, run `$env:PHASE5_INTEGRATION='1'` then `node --env-file=.env.local node_modules/vitest/vitest.mjs run lib/server/__integration__/phase5-fake-clock.test.ts`. Use a disposable database because this suite clears outbox fixtures. Run browser tests separately with the demo seed.
- Real-stack scripts: `node tests/phase3-acceptance/run.mjs` and `node tests/phase4-acceptance/run.mjs` against a running production server + local Supabase.

## 7. Left out / deferred processes

Living documents: `docs/BACKLOG.md` (all deferred items by phase) and `docs/DEFERRED-HARDENING.md` (the four post-Phase-5 hardening items parked on developer request).

Highlights still open before a real launch:
- Real external accounts: Razorpay test keys (no live provider call has ever been made), WhatsApp Business approval + `provider_template_name` values, Tamil templates, Resend sender, DLT SMS registration, hosting and domain.
- Payment event ordering, pending-refund retries and the `/manage` page with OTP fallback remain in [deferred hardening](DEFERRED-HARDENING.md). The CI integration suite is wired locally and awaits a hosted run.
- Transactional outbox is done for confirm/cancel/reschedule; the paid-webhook path remains non-transactional by design (backstopped by replay dedupe, audit and the sweep).
- Cash and UPI collection records, day closing and adding walk-ins from the dashboard remain open. 8A added reschedule and cancel controls to Today.
- Gallery table + storage; settings editing; staff creation and role assignment.
- DPDP data export/deletion flows; data-retention policy for stored webhook payloads.
- A12 "deposit due" message not enqueued; A10 is wired to Manage time off now.
- Two-instance phone-booking race needs a unique idempotency column on appointments.
- Insights utilisation still ignores time off. Phase 7 owner inputs and integration gaps are in `docs/BACKLOG.md`.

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

Review 8C and stop for approval before 8D cash and UPI collection records. Follow [the improvement sequence](PHASES.md#honeyglow-local-improvement-sequence) and [the launch checklist](LAUNCH.md). Use the existing demo without a reset or repeat seed. The developer owns Git commits and pushes. Hosting and customer outreach remain on hold.

### Local demo services

A fresh local setup with `pnpm db:seed` includes all twelve services. For a database that already contains the local demo, run `pnpm db:seed:services` once. This guarded supplement inserts missing rows and assigns newly added services to demo Barber A. It preserves existing appointments, staff settings and price edits. No reset or schema migration is needed.

Haircut and Beard trim retain their existing shop values. The ten items below are demo prices and temporary durations, stored as integer paise and minutes in `supabase/demo-services.sql`. Confirm the menu with the salon before enabling it outside the local demo. The scheduling engine applies the existing five-minute cleanup buffer once per visit.

| Demo service | Price | Duration |
|---|---:|---:|
| Smooth Shave | ₹100 | 15 min |
| Face Masking | ₹150 | 20 min |
| Head Massage | ₹150 | 20 min |
| Hair Colouring | ₹500 | 45 min |
| Hair Straightening | ₹1,000 | 90 min |
| Bright Facial | ₹500 | 45 min |
| Hair Spa | ₹400 | 45 min |
| De-tan | ₹300 | 25 min |
| Threading | ₹50 | 10 min |
| Hair Wash | ₹100 | 10 min |

Try [Head Massage and Hair Wash](http://127.0.0.1:3000/book?service=head-massage&service=hair-wash) for a ₹250, 30-minute visit. Viewing availability does not reserve a slot.
