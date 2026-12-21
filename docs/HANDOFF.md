# Handoff: continue BladeBook on another machine

Last updated: 2026-12-21. Phase 4 approved. Phase 5 (automation engine) is COMPLETE and awaiting developer approval.

## 1. Current phase and task

- **Phase:** 5 - Automation engine (in progress, paused).
- **Phase 3:** COMPLETE and approved (T1-T9b: slot engine, holds, OTP, reschedule/cancel, queue/waitlist, sessions, real-DB concurrency test, booking UI).
- **Phase 4:** COMPLETE and approved (payments, webhook, refunds/receipts, reconciliation).
- **Phase 5 done:** T1 outbox worker/scheduler, T2 templates/channel adapters, T3 A1-A4, T4 A6/A7/A9/A10/A22, T5 template document, T6 fake-clock verification and fixes, and T7 review plus its fix rounds (backend/automation consent, token scrubbing, fail-closed rules, retry budget, A22 catch-up, and the frontend queue consent checkbox).
- **In progress:** none.
- **Next:** developer approval of Phase 5, then Phase 6 only after approval.

## 2. Half-finished work

- No task is currently running. Phase 5 is complete on disk; the T7 fix-round changes are uncommitted.
- Uncommitted areas: Phase 5 review fixes across automation/server/data/integrations, queue consent UI and catalogue keys, migration `20261218100000_outbox_max_attempts.sql` and its SQL suite, plus `docs/PROGRESS.md`, `docs/HANDOFF.md`, and `docs/BACKLOG.md`.
- Last committed code checkpoint: `eeeea01 Phase 5: automation engine (T2-T6)`.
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
- **Test status:** final lead run at the end of Phase 5: lint PASS, typecheck PASS, 1300 unit tests PASS (11 integration tests skipped without the env flag), build PASS. The automation fix round separately reported the DB-backed fake-clock integration suite at 11/11 and all 10 SQL suites passing. E2E was not rerun in the final lead command set; last reported E2E result was 46 passed, 1 skipped.
- **Important:** the uncommitted T7 fix-round work will not be in a fresh clone until you commit and push (agents never push):
  `git add -A; git commit -m "Phase 5: review fixes"; git push`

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

> Read AGENTS.md, docs/PROGRESS.md and docs/HANDOFF.md. Phase 5 (automation engine) is complete and awaiting approval. If I approve it, start Phase 6 (admin dashboard) from docs/PHASES.md. Keep one writing subagent at a time and stop for approval at the end of each phase.
