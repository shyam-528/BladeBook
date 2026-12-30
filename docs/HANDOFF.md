# BladeBook handoff

[Start here for the latest Phase 8C handoff](HANDOFF-8C.md) · 30 December 2026

Customer sign-in now uses a unique ID and password. Guest bookings use private links. See [customer accounts](HANDOFF-8C.md#customer-accounts) and [the office database cleanup](HANDOFF-8C.md#local-demo-cleanup) before resuming on another device.

**Phase 8C is ready for local review.** Seven of the ten [HoneyGlow improvements](PHASES.md#honeyglow-local-improvement-sequence) are implemented. The developer approved 8B. Stop here for approval before 8D. The developer owns commits and pushes.

### Changes since Phase 7

- **Phase 8** added security headers, webhook size and encoding checks, redacted error events, a readiness endpoint, CI database tests and a restore drill. Readiness now checks settings, published services and eligible staff.
- **Phase 8A** fixed the walk-in link and added staff rescheduling and cancellation. The new database function checks the actor, original time and chair before committing a change, notifications and staff audit together. The original 8A milestone used 35 migrations.
- **Phase 8B** brings the mobile storefront, a keyboard-accessible menu, service preselection and English/Tamil customer screens. The latest storefront revision replaces the chair illustration with decorative barbering photography. The dashboard and messages sent outside the site stay unchanged. No database migration.
- **Phase 8C** shows the next opening for a service or barber, supports multiple services in one visit and preselects previous choices from booking history. The server checks eligibility, total price and time before confirmation. The existing appointment tables support this without a migration.
- **8A verification** with 2,555 unit tests, 17 database integration tests, 18 SQL suites, 56 Chromium tests, lint, typecheck, production build and a synthetic restore. The 50-request race left one confirmed appointment. The [8A GitHub run](https://github.com/shyam-528/BladeBook/actions/runs/51532058643) passed migrations and Chromium but failed lint. Check the [latest CI run](https://github.com/shyam-528/BladeBook/actions) for 8B and 8C. The production pilot remains on hold.
- **8B verification** passed Windows lint, typecheck, 2,558 unit and component tests, 17 separately run database integration tests, 18 SQL suites and the production build. All 58 Chromium cases passed on the disposable project before the final language provider placement change. After that change 40 read-only Chromium tests passed on the existing demo, including staff sign-in and keyboard navigation. [Progress](PROGRESS.md) records mobile performance and review notes.
- **8C verification** passed local lint, typecheck, 2,570 unit and component tests, 17 separate database integration tests, 18 SQL suites all 59 Chromium cases and the production build. Production services remain disabled. Check [progress](PROGRESS.md) before addressing hosted CI.

See [progress](PROGRESS.md), [launch risks](LAUNCH.md), [runbook](RUNBOOK.md), [staff guide](STAFF-GUIDE.md) and [full handoff](PROJECT-HANDOFF.md). Keep the project local and preserve the seeded demo.

**Booking review** — [Choose a service](http://127.0.0.1:3000/book) initially shows four choices. Expand with **See more (8)**, select another service and use **Show less**. Selected services stay visible. The Services page still lists all 12.

**Services review** — [Open Services](http://127.0.0.1:3000/services). Old `/barbers` links now lead here. The public directory and homepage staff profiles are retired. Check the photo header, published service cards and appointment banner. Select a published card to preselect its service. Development adds ten display-only prices. The service grid has no timings. Barber selection is still part of booking.

**Gallery review** — [Open Gallery](http://127.0.0.1:3000/gallery). Swipe, use the arrows or click a tilted sample. Select the center card to enlarge it. The samples are licensed Pexels illustrations, separate from work photos. The custom component works locally without a registry key.

**Storefront review** follows the developer’s screen recording. At [Home](http://127.0.0.1:3000/), use the photo arrows or swipe, try the language switch, then scroll to **Make an appointment**. Choose the service and barber to see the price. **Choose a time** opens the calendar without placing a hold. Use **Back** there to add another service. The stock imagery is illustrative. The gallery and staff portraits still require owner-approved photos. See [the image sources and design notes](PROJECT-HANDOFF.md#storefront-reference-update).

To try 8C, open [Haircut + Beard trim](http://127.0.0.1:3000/book?service=haircut&service=beard-trim). The demo menu should show ₹320 and 50 minutes. Continue to the date of the next opening. The slot is only held after you choose a time. Choose a barber on the booking calendar and check the openings for that selection. In [My bookings](http://127.0.0.1:3000/my-bookings), **Book again** starts a fresh visit from a past booking. Check the new price, barber and time before confirming.

To try 8B, choose **தமிழ்** in the header. Pick a service from the homepage, reload the booking page and confirm the language and service selection. Continue to time selection, switch to **English** and check that the booking step stays open. The choice is local to this browser.

To try 8A, use **Join walk-in queue** on the homepage. In **Admin → Today**, sign in as an owner or receptionist, choose a future schedule date and select **View day**. Create a demo phone booking if the day is empty. Use **Reschedule** to choose a new slot with the original barber, or **Cancel booking** and review the warning. The barber role retains its own chair and progress controls only.

## 1. Start the existing local demo

The original development PC has all 36 migrations. Start Docker Desktop and run these commands from the repository root.

```powershell
pnpm db:start
pnpm exec supabase migration up --local
pnpm dev
```

Keep the terminal open. Skip reset and seed on this PC. A reset erases the local database.

| Go to | What to check |
|---|---|
| [Storefront](http://127.0.0.1:3000/) | Open the customer site. |
| [Booking](http://127.0.0.1:3000/book) | Choose a demo service and continue to barber and time selection. |
| [Admin sign-in](http://127.0.0.1:3000/admin/login) | Use `demo.owner@example.test` and the [local demo password](PROJECT-HANDOFF.md#local-demo-accounts). |
| [Manage → Inventory](http://127.0.0.1:3000/admin/manage/inventory) | As owner, record stock movements and review low stock. |
| [Insights → Shop reports](http://127.0.0.1:3000/admin/insights/reports) | As owner, choose a day to see cash-up and the corresponding week. |

## 2. Phase 7 verification

Lint, type checking and the production build passed. The unit and component run passed 2,513 tests. All 17 gated integration tests and 17 SQL suites passed separately. Playwright passed 54 tests and skipped the existing local-catalogue booking case. The owner inventory and report journey passed at 360 px.

On this PC, use `pnpm --filter web exec playwright test --workers=1 --timeout=90000` with a disposable seeded stack. Run the fake-clock tests on a separate, unseeded database as described in [the full handoff](PROJECT-HANDOFF.md).

## 3. Booking decisions

- The customer booking pages are Book, My bookings and Queue.
- Any barber = earliest free slot; ties broken by fewest bookings that day.
- Sign in on My bookings or during checkout. People sharing a number can use different accounts. The two-upcoming-booking limit still applies across the shared mobile.
- The default limit is 10 booking attempts per IP per hour. Account creation and sign-in have a separate throttle.
- Walk-in QR points at `/queue`; waitlist claim window 15 minutes.
- Private links authorize a single guest visit. The server stores the management token hash on the appointment and rechecks the hold before confirmation.

## 4. Commands from a fresh clone

```powershell
git clone https://github.com/shyam-528/BladeBook.git
cd BladeBook
pnpm install
Copy-Item .env.example apps/web/.env.local
pnpm db:start
```

Configure the local Supabase values in `apps/web/.env.local` and keep that file out of Git. For an empty development database, run `pnpm db:seed` once to create synthetic demo data and staff accounts. Run `pnpm dev` to open the site. Never use demo accounts in production.

## 5. Open questions waiting on the developer/owner

- Shop hours 7am-8pm vs Barber A's 9-6 shift; barber working days and breaks.
- Policy text: late cancellation, no-show fee, refund timing, data retention, liability, governing law (policy drafts have markers).
- Confirm the proposed ₹100 deposit after two no-shows in 90 days.
- Real logo and photos, map pin, domain.
- Whether a customer name is required at booking (currently optional, defaults to "Customer").
- Whether the Gallery nav item should hide while the gallery is empty.
- Confirm loyalty and referral rewards, review URL, win-back coupon, festival greeting and developer alert recipient. Review [remaining integrations](BACKLOG.md) and [deferred payment hardening](DEFERRED-HARDENING.md) before launch.
- Approve the final WhatsApp template wording, Tamil versions, and Meta `provider_template_name` values documented in `docs/MESSAGE-TEMPLATES.md`.
- Decide whether Razorpay `payment.failed` should remain terminal when a later `payment.captured` arrives for the same payment.
- Full list: `docs/UX-JOURNEYS.md` §9.

## 6. First prompt for a new session

> Read AGENTS.md, docs/PROGRESS.md and docs/PHASES.md. Review Phase 8C and wait for developer approval before 8D cash and UPI collection records. Preserve the existing demo database and use a disposable project for tests. Keep live messaging, payments, hosting and the pilot on hold.
