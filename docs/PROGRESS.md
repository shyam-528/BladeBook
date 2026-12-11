# Progress

Current phase: Phase 3 - Booking engine (in progress, approved)

## Phase 3 plan

T1 slot engine - T2 availability/holds/any-barber - T3 OTP/confirm/status flow - T4 reschedule/cancel/A5/A8 - T5 waitlist/walk-in queue - T6 API routes - T7 concurrency and edge-case tests - T8 review - T9 customer booking UI (Book, My bookings, Queue; minimal, accessible).
Acceptance: 50 simultaneous requests for one slot produce exactly one booking (real database); breaks, holidays, buffers and closing time tested.

## Done in Phase 3

- T1: Pure slot engine `apps/web/lib/domain/slots.ts` - working hours, breaks, time off, holidays (closed + special hours), clean-up buffer, 15-min step, min notice, book-ahead horizon, closing boundary, Asia/Kolkata. 55 tests.
- T2: `GET /api/v1/availability`, `POST /api/v1/holds`, `DELETE /api/v1/holds/[id]`; any-barber = earliest free slot, ties by fewest bookings that day; hold = 5 min, `blocked_until` = duration + buffer; price/duration from DB only; hashed manage tokens; exclusion constraint maps races to 409 with alternatives.
- T3: `POST /api/v1/otp`, `POST /api/v1/bookings`, `GET /api/v1/bookings/[id]`. Migration `20261211100000_otp_confirm.sql`: `manage_token_hash`, `otp_codes`, `rate_limit_events`, OTP/rate-limit settings. OTP scrypt-hashed, expiring, attempt-limited; dev-only code display and logging (production returns no code - tested); rate limits 3 OTP/mobile/h and 10 booking attempts/IP/h; confirm re-checks the hold and is idempotent; consents recorded.

- T4: Reschedule/cancel, A5 hold expiry, A8 no-show policy - done. `POST /api/v1/bookings/[id]/reschedule|cancel` (manage token, constant-time compare, rate-limited, audit-logged, idempotent); `releaseExpiredHolds` atomic sweep; pure `decideDeposit` policy (deposit only flagged, charging is Phase 4). New SQL suite `supabase/tests/phase3_t4_invariants.sql` wired into CI.

## In progress

- Nothing. Next task is T5 (waitlist + walk-in queue).

## Test status (honest)

- Last full run by the lead: 217 tests passing (end of Phase 2).
- Since then, subagent runs reported: T1 274, T2 330, T3 373 tests passing. Not re-run by the lead.
- T4 result unknown. Re-run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` before continuing.

## Decisions made (2026-12-11)

Developer answers: (1) customer booking UI included as T9 after backend tasks; (2) any barber = earliest free slot, ties by fewest bookings that day; (3) dev OTP logged server-side and shown in dev UI only when NODE_ENV=development, never in production (tested); (4) rate limits 3 OTP/mobile/hour and 10 booking attempts/IP/hour, configurable; (5) `/queue` QR and 15-min waitlist claim confirmed.
Extras required: OTP stored hashed, expiring, attempt-limited; manage tokens random and stored hashed; the 50-request concurrency test must hit the real database with exactly one winner; confirm re-checks the hold is still valid.
Earlier decision: `staff.is_bookable` flag instead of a role filter (an owner may also cut hair).

## Next

- Finish T4, then T5 waitlist/walk-in queue, T6 API routes, T7 tests, T8 review, T9 UI.

## Notes

- Environment: Node 26 local, Node 22 in CI, pnpm 12.26.0, Docker for local Supabase.
- Deferred items: docs/BACKLOG.md. Handoff: docs/HANDOFF.md. Owner questions: docs/UX-JOURNEYS.md §9.
