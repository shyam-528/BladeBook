# Handoff: continue BladeBook on another machine

Last updated: 2026-12-23. Phase 6 (admin dashboard) is COMPLETE and awaiting approval. A detailed end-to-end history is in docs/PROJECT-HANDOFF.md; deferred work in docs/BACKLOG.md and docs/DEFERRED-HARDENING.md.

## 1. Current phase and task

- **Phase:** 5 - Automation engine (in progress, paused).
- **Phase 3:** COMPLETE and approved (T1-T9b: slot engine, holds, OTP, reschedule/cancel, queue/waitlist, sessions, real-DB concurrency test, booking UI).
- **Phase 4:** COMPLETE and approved (payments, webhook, refunds/receipts, reconciliation).
- **Phase 5:** COMPLETE (automation engine, reviewed, fixed). Extra hardening deferred by the developer - see docs/DEFERRED-HARDENING.md.
- **Phase 6 done:** T1 admin auth + guarded shell/role matrix, T2 Today board, T3 Manage area, T4 Customers area.
- **In progress:** none - paused after T4.
- **Next:** T5 Automations, T6 Money, T7 Insights, T8 audit + permission matrix, T9 tester + reviewer.

## 2. Half-finished work

- No task is currently running. Phase 6 T1-T4 are complete on disk but uncommitted.
- Uncommitted areas: admin auth/shell/Today/Manage/Customers code and tests, admin message catalogue keys, `@supabase/ssr` dependency, admin auth seed users, plus the Phase 5 review fixes (transactional outbox migration and SQL suite, marketing/refund/consent/token/lock fixes), `docs/PROGRESS.md`, `docs/HANDOFF.md`, `docs/BACKLOG.md` and `docs/DEFERRED-HARDENING.md`.
- Last committed code checkpoint: `eeeea01 Phase 5: automation engine (T2-T6)`.
- `pnpm test` was last reported at 1606 passed / 16 skipped; one pre-existing queue UI test has flaked and should be watched.
- Repository-wide `pnpm format:check` still reports pre-existing drift in untouched files. Run `pnpm format`, inspect the diff, and rerun checks before committing if a clean format gate is required.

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
- **Test status:** last reported after T4: lint, typecheck and build pass; 1606 unit tests passed, 16 gated integration tests skipped. E2E last passed with 45 passed / 2 skipped. Re-run on resume.
- **Important:** the uncommitted work will not be in a fresh clone until you commit and push (agents never push):
  `git add -A; git commit -m "Phase 5 hardening + Phase 6 admin (T1-T4)"; git push`

## 5. Open questions waiting on the developer/owner

- Shop hours 7am-8pm vs Barber A's 9-6 shift; barber working days and breaks.
- Policy text: late cancellation, no-show fee, refund timing, data retention, liability, governing law (policy drafts have markers).
- Deposit handling: ₹100 after 2 no-shows in 90 days - confirm before Phase 4.
- Real logo and photos, map pin, domain.
- Whether a customer name is required at booking (currently optional, defaults to "Customer").
- Whether the Gallery nav item should hide while the gallery is empty.
- Confirm the transactional-outbox, STOP/inbound-webhook, scheduler-purge, and marketing-cap race items in `docs/BACKLOG.md` before enabling real sends or marketing.
- Approve the final WhatsApp template wording, Tamil versions, and Meta `provider_template_name` values documented in `docs/MESSAGE-TEMPLATES.md`.
- Decide whether Razorpay `payment.failed` should remain terminal when a later `payment.captured` arrives for the same payment.
- Full list: `docs/UX-JOURNEYS.md` §9.

## 6. First prompt for a new session

> Read AGENTS.md, docs/PROGRESS.md and docs/HANDOFF.md. Phase 6 (admin dashboard) is in progress and paused after T4. Continue with T5 Automations, T6 Money, T7 Insights, T8 audit log + permission matrix, T9 tester + reviewer. Keep one writing subagent at a time and stop for approval at the end of the phase.
