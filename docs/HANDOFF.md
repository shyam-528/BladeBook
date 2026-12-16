# Handoff: continue BladeBook on another machine

Last updated: 2026-12-16. Phase 4 approved. Phase 5 (automation engine) is in progress and paused after T1 at the developer's request. Next: T2.

## 1. Current phase and task

- **Phase:** 3 - Booking engine (approved).
- **Phase 3:** COMPLETE and approved (T1-T9b: slot engine, holds, OTP, reschedule/cancel, queue/waitlist, sessions, real-DB concurrency test, booking UI).
- **Phase 4:** COMPLETE and approved (payments, webhook, refunds/receipts, reconciliation).
- **Phase 5 done:** T1 outbox worker + scheduler entrypoint (claim RPC, at-most-once, consent/caps, retries, delivery log, secret-protected job route, guarded pg_cron).
- **In progress:** none - paused after T1.
- **Next:** T2 templates + channel adapters, T3 A1-A4, T4 A6/A7/A9/A10/A22, T5 template text file, T6 fake-clock verification, T7 review.

## 2. Half-finished work

- None: T4 completed after the first handoff draft. All Phase 3 work so far is uncommitted.
- Uncommitted: Phase 3 code (`app/api/v1/`, `lib/domain/{slots,assignment,policies}.ts`, `lib/server/`, `lib/supabase/admin.ts`, `lib/data/{booking,otp}.ts`, `lib/integrations/`), migrations `20261211090000_staff_bookable.sql` and `20261211100000_otp_confirm.sql`, the SQL suites (`rls_and_constraints`, `phase1_acceptance_verify`, `phase3_t4_invariants`), seed updates, sitemap changes, `apps/web/package.json`, `pnpm-lock.yaml`, `docs/PROGRESS.md`.
- Last commit: `498be26 Phase 2: public website`.
- `pnpm format:check` flags four pre-existing files (`bookings/route.ts`, `holds/route.ts`, `lib/data/otp.ts`, `otp.test.ts`) - run `pnpm format` before committing.

## 3. Decisions made today

- Customer booking UI is T9 (after backend tasks): Book, My bookings, Queue; minimal and accessible.
- Any barber = earliest free slot; ties broken by fewest bookings that day.
- Dev OTP is logged server-side and shown in the dev UI only when `NODE_ENV=development`; never returned in production (tested).
- Rate limits: 3 OTP/mobile/hour, 10 booking attempts/IP/hour; values in `settings`.
- Walk-in QR points at `/queue`; waitlist claim window 15 minutes.
- OTP stored hashed, expiring, attempt-limited; manage tokens random and stored hashed; the 50-request concurrency test hits the real database; confirm re-checks the hold.
- No ADR files were created today. New BACKLOG items are in `docs/BACKLOG.md` (bookable-staff flag resolved; policy text, OTP-row purge, optimistic attempt counting, etc.).

## 4. Commands from a fresh clone

```powershell
git clone https://github.com/shyam-528/BladeBook.git
cd BladeBook
pnpm install
pnpm db:start
pnpm db:reset
pnpm dev              # http://localhost:3000
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
```

- `pnpm db:seed` loads synthetic demo data (blocked in production).
- `pnpm db:reset` requires Docker Desktop.
- `.env.local` is not committed: copy `.env.example` and fill local Supabase values from `pnpm exec supabase status`.
- **Test status:** subagent run at the end of T1: lint, typecheck, 1063 unit tests, build and all SQL suites pass. The lead's last own run was at the end of Phase 4 (993 tests); re-run the commands above after resuming. E2E last: 46 passed, 1 skipped.
- **Important:** the uncommitted work will not be in a fresh clone until you commit and push (agents never push):
  `git add -A; git commit -m "Phase 5: automation engine (T1)"; git push`

## 5. Open questions waiting on the developer/owner

- Shop hours 7am-8pm vs Barber A's 9-6 shift; barber working days and breaks.
- Policy text: late cancellation, no-show fee, refund timing, data retention, liability, governing law (policy drafts have markers).
- Deposit handling: ₹100 after 2 no-shows in 90 days - confirm before Phase 4.
- Real logo and photos, map pin, domain.
- Whether a customer name is required at booking (currently optional, defaults to "Customer").
- Whether the Gallery nav item should hide while the gallery is empty.
- Full list: `docs/UX-JOURNEYS.md` §9.

## 6. First prompt for a new session

> Read AGENTS.md, docs/PROGRESS.md and docs/HANDOFF.md. Phase 4 is approved and Phase 5 (automation engine) is paused after T1. Continue Phase 5 with T2 (templates, channel adapters, consent), then T3 A1-A4, T4 A6/A7/A9/A10/A22, T5 template text file, T6 fake-clock verification, T7 review. Keep one writing subagent at a time and stop for approval at the end of the phase.
