# Progress

[Phase 8D](HANDOFF-8D.md) is approved. Eight of ten improvements are complete. Phase 8E, customer haircut history and preferences, is next and has not started. No production release or soft launch.

## Storefront layout after Phase 8D

The full navigation and Book now button appear from 800 CSS pixels, including the 905 px laptop preview. Narrower windows keep the menu and mobile quick actions. The home page scales the hero for narrow laptops. This layout change needs no database update.

## Phase 8D · Cash and UPI receipts

The Today board supports manual payment confirmation on assigned visits. Money shows daily balances and all payments, including the staff member who recorded a counter receipt. Migration `20261230120000_desk_receipts.sql` is applied on the office database. Apply it on other local checkouts before testing. No live gateway or outbound messaging is enabled.

## Phase 8C booking screens

[Local development](HANDOFF-8C.md#local-booking-limits) allows 1,000 booking attempts per rolling hour on loopback. The booking flow shows a server-timed retry countdown at time selection and confirmation. The shared database setting and production limits are unchanged.

The [booking and confirmation update](HANDOFF-8C.md#booking-and-confirmation) adds a responsive shop card, service icons, date navigation and an itemized confirmation with calendar download. The default suite passed 2,529 tests with 18 skipped. Nine read-only Chromium checks passed. [Confirmation checks](HANDOFF-8C.md#verification) used simulated writes.

## Phase 8C account update · 30 December 2026

The shared [sign-in and registration pages](HANDOFF-8C.md#customer-accounts) now route staff to the dashboard and customers to the storefront. A browser check on a disposable Supabase stack verified registration, owner sign-in, switching back to a customer and denial of further dashboard access. Nine focused Chromium checks passed on the local site, including the three mobile routing cases with simulated account responses.

Customers now have optional username and password accounts with private booking history. Shared mobile numbers are supported. See [setup and account testing](HANDOFF-8C.md#customer-accounts). Guest booking replaces customer OTP. A private link authorizes one visit. The dedicated staff portal remains available. See [current guest flow](HANDOFF-8C.md#guest-booking-update). No database reset or new environment variables are needed.

Existing installations need migration `20261230090000_customer_logins.sql`. Run `pnpm exec supabase migration up --local` after starting the local database. The [office demo cleanup](HANDOFF-8C.md#local-demo-cleanup) preserved staff access, the catalogue and both later bookings. Other machines retain their own data.

The [earlier account checks](HANDOFF-8C.md#earlier-account-checks) covered 2,521 passing tests, the separate shared-phone account integration run and mobile browser checks. Password recovery remains open. No public release or Phase 8D work has started.

## Previous GitHub handoff · 29 December 2026

[Resume Phase 8C on another computer](HANDOFF-8C.md). The final local build and 2,573 unit and component tests passed. The 17 database integration tests remained gated. Review GitHub Actions separately. Approval for 8D is pending.

## Compact booking list during 8C review (2026-12-29)

- The first booking step shows four choices and a bilingual **See more** toggle. Collapsing preserves selected services. The separate Services page retains all 12 cards.
- Typecheck, lint, 21 booking component tests and 25 focused Chromium tests passed. Checked English at 360 px and Tamil at 320 px.

## Bookable demo catalogue during 8C review (2026-12-29)

- Replaced the display-only menu with ten additional database services assigned to the local demo barber. All 12 now use the same booking, pricing and availability logic. [Setup and temporary durations](PROJECT-HANDOFF.md#local-demo-services) are documented. The guarded supplement inserted ten rows, then zero on repeat. No database reset or schema migration.
- Homepage service choices show the price. Service durations and the next opening appear on the booking page. Business hours and existing appointment dates remain visible.
- Lint, typecheck, 2,571 unit and component tests and all 47 public Chromium tests passed. The 17 gated database tests were skipped. At 360 px Tamil booking showed the Head Massage duration while Services showed no timings. A separate browser pass followed all 12 links to calendars with available slots, checked the combined Head Massage and Hair Wash quote and made zero API writes.

## Service prices and gallery during 8C review (2026-12-29)

- The local development menu shows 12 cards with line icons, names and prices. The ten additional prices were approved for display in the demo only. The two published services remain bookable. Timing stays in appointment selection and booking. No database changes.
- Seven existing Pexels photos illustrate the custom Gallery carousel in English and Tamil. Visitors can drag, swipe, select a card, use the keyboard or enlarge the center photo. Consented work photos remain separate. See [the implementation and registry notes](PROJECT-HANDOFF.md#storefront-reference-update).
- Both React Bits registry definitions are configured. The official install stopped because the license variable was unavailable. The developer subsequently supplied the motion reference for this independent implementation.
- Lint, typecheck, 2,573 unit and component tests and 46 public Chromium tests passed. The 17 gated database tests were skipped. Confirmed slide movement and checked both pages at 320 px in Tamil with no horizontal overflow.

## Services revision during 8C review (2026-12-29)

- Removed the public Barbers directory from navigation, the footer, the homepage and the sitemap. Old `/barbers` bookmarks redirect to [Services](http://127.0.0.1:3000/services). The booking flow still offers qualified barbers.
- Followed the second recording with a full-width photo header, centered service cards and a dark appointment banner. The catalogue shows published services only. Prices, durations and next openings still come from the server. No migration or changes to the demo data.
- Lint, typecheck and 2,571 unit and component tests passed. The 17 gated database tests were skipped. All 44 public Chromium tests passed, including the redirect, Tamil navigation, service preselection and booking without an automatic hold.

## Storefront revision requested during 8C review (2026-12-29)

- Updated the public layout to follow the supplied desktop screen recording. The photo slider supports buttons, keyboard controls and touch. The desktop header stays visible while scrolling. The mobile action bar and Tamil switch remain available.
- The appointment panel reads published services and qualified barbers. The next opening, total and duration come from the existing API. Selecting **Choose a time** opens that day’s calendar and checks times again. No hold is created by the shortcut.
- Added dedicated public styles, a locally bundled display typeface and decorative photos with [source details](PROJECT-HANDOFF.md#storefront-reference-update). The demo uses initials for missing barber portraits and clear empty states for missing gallery photos and reviews. No database changes, live messaging, payment changes or new phase.
- The production build, lint, typecheck, 2,574 unit and component tests and 47 public Chromium tests passed. The 17 gated database tests were skipped in this UI run. After a final wordmark spacing adjustment, all 13 home and language checks passed again.
- The homepage fit nine viewport widths from 320 to 1440 pixels in English and Tamil. A local mobile Lighthouse run on the production build scored 91 for performance, 100 for accessibility and 100 for SEO. These are local measurements.

## Phase 8C - Live openings, combined services and repeat visits (2026-12-29)

- Implemented improvements 2, 3 and 4. Seven of ten improvements are now implemented locally. The next group covers staff cash and UPI collection records.
- The service and barber cards and the booking summary show current openings in English and Tamil. Continue starts on the earliest available date. A preview never reserves the chair.
- The server quotes all selected services, checks that one barber can perform them all, saves separate line items and blocks the combined time plus one cleanup buffer. The hold and fresh confirmation recheck the selection. No migration or data reset is required.
- **Book again** uses the previous service IDs and barber when available. The customer reviews current terms, chooses a new time and gives fresh consent. An unavailable service requires a new selection. Rescheduling checks the entire visit.
- Windows lint, typecheck and 2,570 unit and component tests passed. All 17 gated database integration tests ran separately and passed, as did all 18 SQL suites. No migration was needed because `appointment_services` already stores multiple lines and the existing exclusion constraint covers `blocked_until`.
- All 59 Chromium tests passed with retries disabled on the separate Supabase project. The first run reached the three-request OTP limit. The final scenarios use one OTP for a single booking and two for the combined booking and account sign-in. The combined case confirms ₹320 for 50 minutes, moves the appointment, cancels it, then checks that **Book again** preselects the two services and barber without placing a hold. The limit is unchanged.
- The production build generated 65 pages. A mobile Lighthouse check on the local production homepage scored 99 for performance, 100 for accessibility and 100 for SEO. Largest Contentful Paint was 0.9 s and cumulative layout shift was 0. Lighthouse flagged the page and request cache policies as preventing back/forward caching. Keep live availability uncached and recheck performance on the intended host.
- Checked the English and Tamil combined selection at 360 px. The admin acceptance setup can open Tuesday in the disposable project. The original demo has no active Tuesday hours, in line with the shop’s weekly closure.
- Stopped the disposable project and restored the development server at http://127.0.0.1:3000. The home, booking, admin login, readiness and live quote routes returned HTTP 200. Readiness was true. The original demo returned ₹320 for 50 minutes plus a single five-minute buffer. No booking was placed in the original demo during this check.

## Phase 8B - Public storefront and Tamil (2026-12-29)

- Implemented improvements 5 and 6. The public site has a new illustrated hero, mobile menu, reusable service cards that preselect the service, refreshed barber profiles, gallery styling, keyboard controls and reduced-motion support.
- English is the default. Choosing தமிழ் or English changes the public pages, booking flow, account, queue, feedback and policy drafts in place. The browser remembers a language code. Client components hydrate using the server's English snapshot before applying the preference. Admin and outbound messages are unchanged.
- Only known menu labels are translated. Keep owner-entered names, descriptions and photos as supplied. Review Tamil and policy wording with the shop before launch. Keep real OTP and hosting on hold.
- No database change. Server reads, booking IDs, pricing, availability, payment checks and consent rules are unchanged. Ran database checks against an isolated local Supabase project.
- On a separate test project, 18 SQL suites, 17 database integration tests and 58 Chromium tests passed with browser retries disabled. Both homepage and language test files then passed twice more. These include 360 px layout, keyboard navigation, Tamil across reloads, continued booking after a language switch, and English staff sign-in.
- Local lint, typecheck and all 2,558 unit and component tests passed. After the layout change, 40 read-only Playwright checks passed on the existing demo. The home, booking, admin sign-in and readiness routes all returned HTTP 200 with readiness true. The first production build exposed a route dependency in the root provider. Moving language selection into the public layout and shared fallback screens restored the static build (64 pages). Lighthouse 13.8.0 mobile on the local production homepage recorded performance 86, 100 and 99 (median 99), accessibility 100 and SEO 100 in each run, LCP 0.9 s and CLS 0. The first run missed the performance target of 90. Recheck on the intended host before launch.
- The developer approved 8B and requested 8C.

## Phase 8A - Walk-ins and appointment changes (2026-12-24)

- Completed items 1 and 8 of the [ten requested improvements](PHASES.md#honeyglow-local-improvement-sequence). The homepage offers separate timed booking and walk-in paths. Owners and receptionists can look ahead 30 days, reschedule with the original barber or cancel an upcoming confirmed appointment. The existing cancellation and reschedule windows still apply.
- Staff identity comes from the verified session. Server-side slot selection uses the original service snapshots and excludes the appointment being moved. The database checks staff status, chair and original start under lock and records the staff audit with the update and change notices. Existing waitlist and refund handling continues after the transaction.
- Applied only `20261228090000_desk_booking_changes.sql` to the local demo. Verified 35 migrations and unchanged counts for appointments, staff, customers and services. No reset or reseed of the original demo.
- Verified lint, typecheck, production build (64 static pages), 2,555 unit tests, 17 integration tests on a fresh database, 18 SQL suites and the synthetic restore drill. All 56 Chromium tests passed with one worker and zero retries, including a 360 px booking move, dismissal of a cancellation, confirmed cancellation and reload. The original demo answered health readiness, home, queue, booking and admin sign-in checks.
- At this checkpoint, remaining work included the other eight improvements and [launch risks](LAUNCH.md). 8B covers the storefront redesign and English/Tamil switching.

## Phase 8 - Initial testing and launch baseline (2026-12-24)

- The developer requested local use only and confirmed no production OTP provider is approved. Preserve the original seeded demo. See [launch checklist and security review](LAUNCH.md), [operations runbook](RUNBOOK.md) and [staff guide](STAFF-GUIDE.md).
- Added security headers, bounded webhook ingestion, redacted request-error events and a booking readiness probe. Unconfigured production OTP requests now fail before writing a code. Development still shows fake codes on screen and omits them from logs.
- Extended browser coverage through booking, sign-in, rescheduling and cancellation. The contention test now confirms the sole winner and checks the database. CI now includes all SQL suites, an isolated restore drill, the gated integration suite and a seeded browser environment. No application schema change was needed.
- Lint, typecheck and the production build passed (64 static pages). 2,533 unit tests passed. The 17 gated cases skipped by default passed separately on a fresh database. All 34 migrations applied and 17 SQL suites passed. The synthetic restore, 59 fake payment checks and all 55 Chromium tests passed. The final browser run used one worker and no retries.
- 50 concurrent availability reads agreed. 50 simultaneous holds produced 1 winner and 49 conflicts. Fake OTP confirmation left one confirmed row. All six audited pages reached the mobile Lighthouse targets. See [results and limitations](LAUNCH.md).
- Production host, OTP delivery, real provider sandbox checks, backups, alerts, hosted CI evidence, staff and customer pilot remain open. The original demo passed read-only health, readiness, booking and admin sign-in checks after isolated testing.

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

- T2: Templates and channel adapters - done. WhatsApp Cloud API and Resend email adapters, honest SMS stub, provider factory (fails closed), single channel-routing decision, template lookup with English fallback + placeholder validation, delivery-log read helper; migration `20261217100000_template_locales.sql`; 1148 tests.
- T3: A1-A4 booking automations + due-automation scan - done. A1 on confirmation (incl. paid and waitlist claim), A2/A3 scan with late-booking skip, A4 change notices (customer + barber) that supersede pending reminders, token-authenticated calendar.ics route, seeded A1-A4 templates/rules; 1202 tests. Gaps flagged: outbox write is not in the same DB transaction as the booking write; A12 "deposit due" message not enqueued.
- T4: A6/A7/A9/A10/A22 automations - done. A6 waitlist offer from offerFreedSlot, A7 late customer + desk scan, A9 next-in-queue scan, A10 absence service (no time-off write path yet), A22 staff schedule scan; shared enqueue plumbing; 7 seeded rules/templates; 1240 tests.
- T5: Template text document for approval - done. docs/MESSAGE-TEMPLATES.md: all 14 seeded templates (body, ordered variables, utility category), Meta submission checklist, later-phase automation list, OWNER INPUT NEEDED items. Found: 7 bodies end with a parameter (Meta rejection risk), provider_template_name unset, no Tamil rows.
- T6: Fake-clock verification and fix round - done. The tester found 2 real defects (A22 never fired because PostgREST `HH:MM:SS` times were rejected; enqueue payload keys did not match snake_case template placeholders). Fixed: time parsing accepts `HH:MM:SS`/fractional seconds, payload keys unified with the seeded templates' variables, closing text added to the 7 template bodies that ended with a parameter, A13 grammar corrected. Re-verified: fake-clock integration suite 10/10 against a real DB, 1259 unit tests reported passing, all 9 SQL suites pass (25 migrations at that point). The retry-budget question was later resolved in T7: the effective budget is now one initial send + three retries.

## Phase 7 - Retention, bot and operations (approved)

Plan: T1 inbound WhatsApp webhook + STOP + A11 bot, T2 loyalty/referral/coupons, T3 marketing A15-A19, T4 operations A14/A23-A26, T5 inventory + reports, T6 tester + reviewer.
Acceptance (PHASES.md): opted-out customers get no marketing; quiet hours and caps are tested; report totals match the payment records.

- T1: Inbound WhatsApp webhook, STOP handling and A11 bot - done. Raw-body X-Hub-Signature-256 verification, per-item webhook_events de-dup, delivery status recording, STOP/UNSUBSCRIBE revokes marketing consent (booking messages kept) with consent row + audit, deterministic menu bot (book -> hold + website link, change/cancel -> my-bookings, prices, hours, human hand-off) with 24 h window and per-phone rate limit; migration `20261223100000_whatsapp_inbound_bot.sql`; 2217 tests. Gap: /book cannot adopt the bot-created hold yet.
- T2: Loyalty (A20), referral (A21), coupon application - done. One earn per completed visit (idempotent), 10th-visit reward from the ledger, both-side referral credit on the friend's first paid visit with self/duplicate blocked, server-side coupon quote with exactly-once redemption and discounted snapshots; migration `20261224100000_loyalty_referrals_coupons.sql`; 2297 tests. Open owner input: reward values.
- T3: Marketing automations A15-A19 - done. A15 (+2 h, same Google review link for all, no rating filter), feedback page with hashed bearer token feeding A16 owner alert, A17 at 21 days, A18 at 60 days with expiry, A19 festival-only (no birthday column). All customer rows are marketing-gated (opt-in, quiet hours, cap, STOP). 5 templates/rules seeded; migration `20261225100000_retention_marketing_automation.sql`; 2365 tests. OWNER INPUT NEEDED: google_review_url, win_back_coupon_code, festival_greeting.
- T4: Operations automations A14/A23/A24/A25/A26 - done. Closing-time cash-up to owner contacts, calendar-sync scan behind a CalendarIntegration (fake + documented Google stub, external ids persisted), low-stock alerts with a reorder list, Monday weekly report, system-watch alerts with a Today dashboard card (backups explicitly not implemented). Owner reports are utility, deduped per day/week/signature, migration `20261226100000_operations_automations.sql`, SQL suite, 2444 tests.
- T5: Inventory and reports - implemented. Owner-only Manage → Inventory (`/admin/manage/inventory`) creates and edits products, records signed stock movements, and shows low products and the 25 latest movements in IST. Migration `20261227100000_inventory_reports.sql` adds owner alert reads, audited stock changes and duplicate submission protection. A24 runs after saves and in the scheduler. The reorder list remains visible when A24 is off.
- T5: Insights → Shop reports (`/admin/insights/reports?day=YYYY-MM-DD`) shows a shop day's cash-up alongside the Monday–Sunday week containing that date. The daily and weekly summaries share the A14/A25 formulas. Captured payments less processed refunds determine net revenue. Pending refunds stay separate. A stock movement alone never records a payment.
- T6 review: A24 previously ignored products beyond the first 100. It now checks all products and pages through open alerts. The Insights query now includes legacy rows without capture or processing timestamps using the creation date. Migration `20261227110000_reserve_marketing_send.sql` locks the marketing consent row and reserves a monthly send before the provider call. It counts in-flight sends, rechecks STOP and enforces 09:00–21:00 IST. A concurrent PostgreSQL test with one remaining slot returned one approval and one cap rejection.

- T6 verification on an isolated Supabase project passed all 34 migrations, all 17 SQL suites and all 17 fake-clock tests with a fake notifier. The A19 test checks 21:00 deferral, 09:00 release, a third monthly send blocked and a subsequent opt-out. No live messages were sent.
- Browser verification with the guarded demo seed passed 54 tests and skipped the existing local-catalogue booking case. Run `pnpm --filter web exec playwright test --workers=1 --timeout=90000` on this machine. The initial six-worker run timed out under memory pressure. The repeat run uncovered cleanup of completed appointments with append-only loyalty entries. Cleanup now targets only active test appointments. Owner inventory and reports at 360 px and role denials passed. The shared admin guard now waits for the request before checking the session to avoid prerender errors.

- Final checks passed for `pnpm lint`, `pnpm typecheck`, `pnpm --filter web test --maxWorkers=3` (2,513 passed, 17 gated tests run separately above) and `pnpm build` (63 pages generated).

## Next

- The original demo has 35 migrations. The approved seed was loaded once into the empty database. Start Docker Desktop, run `pnpm db:start` and then `pnpm dev` after a restart. No reset or repeat seed is needed.
- Open Manage → Inventory and Insights → Shop reports as the owner. See the Phase 7 follow-up in `docs/BACKLOG.md` for outstanding integrations and owner inputs.
- Review Phase 8C and wait for approval before 8D. Keep work local until the developer changes that decision.

## Earlier Phase 5 review and deferral history

- T7: Reviewer pass - done, no blockers. Seven should-fix findings in fix rounds: backend/automation first (enqueue-failure audit + A4 replay, queue/waitlist consent persistence, manage-token scrubbing/redacted logs, fail-closed missing rules, retry-budget alignment, A22 catch-up), then the queue consent checkbox UI.
  - Backend/automation fix round - done: cancelled-replay re-enqueues A4, enqueue failures are audit-logged, queue/waitlist APIs persist explicit booking-message consent, terminal outbox payloads scrub raw manage tokens and dev logs no longer print bodies, missing automation rules fail closed, retry budget aligned to 1 send + 3 retries (migration `20261218100000_outbox_max_attempts.sql`), A22 has a bounded 2-hour catch-up window. Reported: 1297 tests, build, 10 SQL suites and fake-clock integration 11/11 pass.
  - Frontend queue consent checkbox - done: unticked-by-default booking-message opt-in in the walk-in form; tests verify the submitted value is false when unchecked and true only when checked.
  - Pre-Phase-6 hardening part 1 - done: booking confirm/cancel/reschedule and their outbox writes are atomic Postgres RPCs; a healing sweep queues missing A1 and due A2/A3 messages for confirmed appointments; rollback tests prove forced outbox failures leave appointments unchanged (SQL suite `phase5_t8_booking_outbox_transactions.sql`, integration suite 16/16 on a fresh DB, 27 migrations).
  - Pre-Phase-6 hardening part 2 - **BLOCKED by the provider free usage limit** (repeated on 2026-12-21; no files written). Developer priorities when quota returns, in order: (1) captured-wins payment status with tests for failed-then-captured, captured-then-failed and replays; settle or refund; and daily reconciliation catching provider-captured payments missing locally. (2) pending-refund retries with backoff and a dead-letter state. (3) /manage page for the manage-link token with OTP fallback. (4) marketing templates fail closed until inbound STOP exists, with a test. Then: reviewer pass on the payment and manage-link code, and set PHASE5_INTEGRATION in CI.

## Phase 6 - Admin dashboard (in progress)

Plan: T1 admin auth + guarded shell and role matrix, T2 Today, T3 Manage, T4 Customers, T5 Automations, T6 Money, T7 Insights, T8 audit log + permission tests, T9 tester + reviewer.
Acceptance (SPEC §10): the owner can run a full day without developer help; permission tests pass.

- T1: Admin auth and guarded shell - done. Supabase Auth staff sign-in via @supabase/ssr cookie sessions, Next 16 proxy guard, server-side role resolution through RLS (never client-supplied), role matrix enforced per page, seeded demo staff accounts (production-guarded), admin shell + placeholders, permission tests; 1382 tests.
- T2: Today view - done. Per-barber timeline (barber sees own column only), guarded check-in/start/complete/no-show (grace window), phone booking via the existing hold + exclusion constraint with explicit consent, walk-in call/start/complete/remove, masked mobiles, audit rows; 1464 tests.
- T3: Manage area - done. Owner-only tabs for services (rupee input -> paise), staff + skills, working hours, time off (calls the A10 absence automation after insert), holidays, coupons; honest gallery "not available yet" (no table exists); 13 guard-first audited actions, 68 new tests; 1532 tests.
- T4: Customers area - done. Searchable list (name/mobile, paginated), detail with visit history, consent timestamps, no-show and completed counts, upcoming bookings and style note; masked mobiles with an audited owner/receptionist reveal; barbers denied the area (matches SPEC §10 and the role matrix). 74 new tests; 1606 tests.
- T5: Automations area - done. Owner-only rule toggles, editable timing (bounded), template preview with sample values, test send that only targets the signed-in staff member (never a customer, fails visibly without a channel), masked delivery/failure log with rule/status/date filters; 86 new tests; 1692 tests.
- T6: Money area - done. Role-aware day view of payments/refunds, unpaid balances, A14 cash-up totals by method and barber (integer paise, pure domain module), expenses (owner-only per RLS/UX), commission view, injection-safe RFC 4180 CSV export with audit; 1758 tests.
- T7: Insights area - done. Owner-only 7/30/90-day and custom ranges: revenue (captured minus processed refunds per day), chair utilisation (booked vs working minutes, holidays excluded, capped display), repeat rate, no-show rate (late cancellations defined via free_cancel_hours), peak hours - every formula shown, zero denominators as empty state, integer paise; 1823 tests.
- T8: Audit log + full permission matrix - done. Authoritative 36-row matrix in lib/admin/permissions.ts used by all area guards; matrix asserted at access, service and action level; owner-only audit page with safe-detail allowlist (no raw before/after, mobiles or tokens), filters and pagination; read-only settings view; 2103 tests.
- T9a: Tester verification - PASS on the real stack. Owner full day via the real UI (phone booking, walk-in, check-in/start/complete, cash-up/unpaid reflection, all areas open); receptionist and barber denials verified at UI, route and RLS level; barber isolation proven; 11 SQL suites pass; 2103 unit tests; e2e 49 passed, 4 flaky-on-retry, 1 skipped. Noted: home.spec has a pre-existing dev/prod mismatch against a production build; some public specs flake on cold compiles. Open questions: no cash-payment recording, no admin add-walk-in form.
- T9b: Reviewer pass and fix rounds - done. One blocker (Money reads silently truncated at the PostgREST 1000-row cap) fixed with shared pagination; should-fix fixes: audit rows now record the acting staff id, audit payloads store lengths/codes instead of free text or names, phone booking is idempotent within an instance + replays across instances (a two-instance concurrent race still needs a unique idempotency column), barber Today shows "payment status not visible to your role", STOP wording corrected, LIKE filters escaped, CSV export audit fails closed, public signup disabled, login throttled per IP/email, payments/refunds are staff read-only (migration `20261223090000_financial_records_staff_read_only.sql`).
- Final lead checks: pnpm lint PASS, pnpm typecheck PASS, pnpm test PASS (2129 tests; 16 gated integration tests skipped), pnpm build PASS (55 pages).
- Note: one earlier full test run failed on the pre-existing flaky queue test (`queue-join.test.tsx` position assertion); it passed in isolation and on the next full run.

## Pre-Phase-6 hardening (deferred by the developer, 2026-12-21)

The developer directed us to defer this and proceed to Phase 6. Full handoff: docs/DEFERRED-HARDENING.md.

Done:
- Transactional outbox: booking confirm/cancel/reschedule and their outbox writes are atomic Postgres RPCs (migration `20261219090000_booking_outbox_transactions.sql`); healing sweep queues missing A1 and due A2/A3 for confirmed appointments; rollback tests force the outbox insert to fail and prove the appointment is unchanged (SQL suite `phase5_t8_booking_outbox_transactions.sql`; integration suite 16/16 on a fresh DB). Paid-webhook confirmation intentionally stays non-transactional (different guard; backstopped by replay dedupe, audit and the sweep).

Still missing (code work blocked by quota):
- Superseded in Phase 7. Inbound STOP handling and an atomic pre-send marketing check are now implemented.
- Pending-refund retries - not implemented; reconciliation still marks pending refunds as in flight.
- Captured-wins payment status - not implemented: `failed` is terminal (`canTransitionPayment` has `failed: []`), so a Razorpay `failed` -> `captured` sequence is ignored.
- Manage-link page - not built: no route under `app/**/manage/**`; customers manage bookings via the OTP session or the raw manage token APIs.

Verified on the final code (run by the lead):
- `pnpm test:e2e` - **45 passed, 2 skipped** (44 s). Skipped e2e: `booking.spec.ts` "completes a booking against the local catalogue" and `services.spec.ts` "every listed service has a book link carrying the service" - both need a configured local Supabase catalogue.
- Skipped unit tests - **16**, not 11 (the gated suite grew): all in `lib/server/__integration__/phase5-fake-clock.test.ts`, skipped because `PHASE5_INTEGRATION` is not set. They need Docker + local Supabase plus `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. They cover A2, A3, A7, A22, A9, A6, cancel-after/before-reminders, worker re-check, terminal token scrub, reschedule, healing sweep (2), and transactional cancel/reschedule/confirm rollback (3).
  - Final lead checks: pnpm lint PASS, pnpm typecheck PASS, pnpm test PASS (1300 tests passed; 11 skipped integration tests), pnpm build PASS. Repository-wide Prettier still reports pre-existing drift in untouched files; run `pnpm format`, inspect the diff, and re-check before committing if a clean format gate is required.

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
