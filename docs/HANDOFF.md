# BladeBook handoff

**Paused at the developer's request on 2026-12-24 after Phase 8A.** Two of the ten [HoneyGlow improvements](PHASES.md#honeyglow-local-improvement-sequence) are implemented. Phase 8B has not started. Wait for approval before beginning the storefront redesign and English/Tamil language switch.

### Changes since Phase 7

- **Phase 8** added security headers, webhook size and encoding checks, redacted error events, a readiness endpoint, CI database tests and a restore drill. Development still displays fake OTPs on screen. Production OTP and readiness return 503 until a delivery provider is approved and implemented.
- **Phase 8A** fixed the walk-in link and added staff rescheduling and cancellation. The new database function checks the actor, original time and chair before committing a change, notifications and staff audit together. The original local demo has 35 migrations and its existing data.
- **Verified locally** with 2,555 unit tests, 17 database integration tests, 18 SQL suites, 56 Chromium tests, lint, typecheck, production build and a synthetic restore. The 50-request race left one confirmed appointment. The production pilot and hosted CI results remain unverified.

See [progress](PROGRESS.md), [launch risks](LAUNCH.md), [runbook](RUNBOOK.md), [staff guide](STAFF-GUIDE.md) and [full handoff](PROJECT-HANDOFF.md). Keep the project local and preserve the seeded demo.

To try 8A, use **Join walk-in queue** on the homepage. In **Admin → Today**, sign in as an owner or receptionist, choose a future schedule date and select **View day**. Create a demo phone booking if the day is empty. Use **Reschedule** to choose a new slot with the original barber, or **Cancel booking** and review the warning. The barber role retains its own chair and progress controls only.

## 1. Start the existing local demo

The original development PC has all 35 migrations and the approved demo fixtures. Start Docker Desktop and run these commands from the repository root.

```powershell
pnpm db:start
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
- The local development screen shows the fake OTP. Codes are omitted from logs. Production OTP and readiness return 503 until a real delivery adapter is approved and implemented.
- Rate limits: 3 OTP/mobile/hour, 10 booking attempts/IP/hour; values in `settings`.
- Walk-in QR points at `/queue`; waitlist claim window 15 minutes.
- OTP stored hashed, expiring, attempt-limited; manage tokens random and stored hashed; the 50-request concurrency test hits the real database; confirm re-checks the hold.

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

> Read AGENTS.md, docs/PROGRESS.md and docs/PHASES.md. Review Phase 8A and wait for developer approval before 8B. Preserve the existing demo database and use a disposable project for tests. Keep live messaging, payments, hosting and the pilot on hold.
