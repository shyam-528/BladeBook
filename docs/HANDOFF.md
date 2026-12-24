# BladeBook handoff

**Phase 7 is approved. Phase 8 has not started.** See [progress](PROGRESS.md) for verification results and [the full handoff](PROJECT-HANDOFF.md) for project history.

## 1. Start the existing local demo

The original development PC has all 34 migrations and the approved demo fixtures. Start Docker Desktop and run these commands from the repository root.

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
- Dev OTP is logged server-side and shown in the dev UI only when `NODE_ENV=development`; never returned in production (tested).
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

> Read AGENTS.md, docs/PROGRESS.md, docs/HANDOFF.md and docs/PHASES.md. Phase 7 is approved. Review outstanding risks in docs/BACKLOG.md and plan Phase 8 testing and launch. Preserve the existing local demo database.
