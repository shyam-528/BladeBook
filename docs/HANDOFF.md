# Handoff: continue BladeBook on another machine

Last updated: 2026-12-17. Phase 4 approved. Phase 5 (automation engine) is paused after the T6 fake-clock fix round, before the T7 review.

## 1. Current phase and task

- **Phase:** 5 - Automation engine (in progress, paused).
- **Phase 3:** COMPLETE and approved (T1-T9b: slot engine, holds, OTP, reschedule/cancel, queue/waitlist, sessions, real-DB concurrency test, booking UI).
- **Phase 4:** COMPLETE and approved (payments, webhook, refunds/receipts, reconciliation).
- **Phase 5 done:** T1 outbox worker/scheduler, T2 templates/channel adapters, T3 A1-A4, T4 A6/A7/A9/A10/A22, T5 template document, and T6 fake-clock verification plus its fix round.
- **In progress:** none - paused after the T6 fix round.
- **Next:** T7 reviewer pass only. Do not start final checks or Phase 6 until the reviewer reports and the developer resumes the work.

## 2. Half-finished work

- No task is currently running. Phase 5 T2-T6 (including the T6 fixes) is complete on disk but uncommitted.
- Uncommitted areas: automation templates/worker/scan and channel adapters, booking calendar route, T6 time/payload fixes, template migrations `20261217100000` through `20261217130000`, Phase 5 SQL suites, `docs/MESSAGE-TEMPLATES.md`, and `docs/PROGRESS.md`.
- Last commit: `caed0ee Phase 5: automation engine (T1)`.
- `pnpm format:check` had pre-existing drift reported during Phase 5. Run `pnpm format`, inspect the diff, then rerun checks before committing.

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
- **Test status:** reported after the T6 fix round: lint, typecheck, build and all 9 SQL suites pass; 1259 unit tests pass; the DB-backed fake-clock integration suite passes 10/10 when `PHASE5_INTEGRATION=1`. The lead has not independently rerun the enlarged suite since Phase 4, so rerun the commands above on resume. E2E last: 46 passed, 1 skipped.
- **Important:** the uncommitted work will not be in a fresh clone until you commit and push (agents never push):
  `git add -A; git commit -m "Phase 5: automation engine (T2-T6)"; git push`

## 5. Open questions waiting on the developer/owner

- Shop hours 7am-8pm vs Barber A's 9-6 shift; barber working days and breaks.
- Policy text: late cancellation, no-show fee, refund timing, data retention, liability, governing law (policy drafts have markers).
- Deposit handling: ₹100 after 2 no-shows in 90 days - confirm before Phase 4.
- Real logo and photos, map pin, domain.
- Whether a customer name is required at booking (currently optional, defaults to "Customer").
- Whether the Gallery nav item should hide while the gallery is empty.
- Confirm `max_attempts`: currently the total budget (default 3 = one send + two retries); set 4 if three retries are wanted.
- Approve the final WhatsApp template wording, Tamil versions, and Meta `provider_template_name` values documented in `docs/MESSAGE-TEMPLATES.md`.
- Decide whether Razorpay `payment.failed` should remain terminal when a later `payment.captured` arrives for the same payment.
- Full list: `docs/UX-JOURNEYS.md` §9.

## 6. First prompt for a new session

> Read AGENTS.md, docs/PROGRESS.md and docs/HANDOFF.md. Phase 5 T1-T6 are complete and paused before T7. Run only the T7 reviewer pass next; return any findings to the owning automation/backend subagent, then stop for developer approval. Do not start Phase 6.
