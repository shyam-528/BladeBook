# Deferred hardening handoff (after Phase 5)

Created 2026-12-21. This is a historical deferral list. Phase 7 implemented inbound STOP handling. Phase 8 wired the gated tests into CI. Check [current progress](PROGRESS.md) before resuming an item.

## Why deferred

Repeated provider free-usage-limit errors stopped every subagent run before any file was written. Nothing is half-finished - all items start from scratch.

## Items, in the developer's priority order

1. **Captured-wins payment status** (backend)
   - Current status: MISSING. `canTransitionPayment` has `failed: []`, so `failed -> captured` is ignored; Razorpay documents a later captured event.
   - Required: allow `failed -> captured` and settle normally (confirm if the appointment/hold is valid, otherwise the existing late-payment refund/alternatives path); stale `failed` never regresses `captured`/`partially_refunded`; a duplicate/late `captured` for a `refunded` payment is ignored (no confirm, no new refund); replays idempotent; update the T1 domain tests.
   - Also: daily reconciliation must clearly surface a provider-captured payment missing locally (classifier `missing_locally`) with a test.

2. **Pending-refund retries** (backend)
   - Current status: MISSING. Reconciliation marks pending refunds as in flight; no retry exists.
   - Required: retry pending refunds from `POST /api/v1/jobs/run` and/or reconciliation with the existing idempotency keys; minimal columns (attempts, next_retry_at, last_error_code) if needed; bounded attempts with backoff then a `failed` dead-letter state; no lost or duplicate provider refunds; tests for fail-then-succeed, exhausted attempts, repeated runs, and webhook-processed refunds still reconciling.

3. **/manage page for the manage-link token, with OTP fallback** (frontend)
   - Current status: MISSING. No route under `app/**/manage/**`; actions exist only via the OTP session or raw token APIs.
   - Required: page that takes the manage token from the link, shows the booking, allows reschedule/cancel via the manage-token endpoints, and falls back to mobile + OTP sign-in when the token is invalid/missing. Mobile-first, accessible, message-catalogue text, tests.

4. **Marketing templates fail closed until inbound STOP handling exists** (automation)
   - Current status: MISSING. The worker would send an eligible marketing row; inbound WhatsApp STOP ingestion is Phase 7 work.
   - Required: a hard capability gate using a typed signal (outbox `message_kind`, rule or template category), stable skip/dead-letter reason, delivery-log entry, zero notifier calls; a test proving an otherwise fully eligible marketing message cannot send while a utility message does.

5. **PHASE5_INTEGRATION in CI** (backend)
   - Phase 8 configured the 17 tests on a fresh disposable stack before the CI browser seed. The suite passed locally on an unseeded project. Verify the first hosted workflow run after the developer pushes.

6. **Reviewer pass on the payment and manage-link code** (reviewer)
   - Run after items 1-4.

## Resume prompt

> Read AGENTS.md, docs/PROGRESS.md and docs/LAUNCH.md. Confirm which deferred items remain open. Prioritize payment ordering and reconciliation, pending-refund retries and the manage-link page. Preserve the existing local demo and keep external delivery disabled.

## Known constraints

- No real Razorpay keys: provider behaviour is exercised with the deterministic fake.
- Integration suite needs Docker + local Supabase + `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `PHASE5_INTEGRATION=1`.
