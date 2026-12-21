# Deferred hardening handoff (after Phase 5)

Created 2026-12-21. The developer directed us to defer these items and proceed to Phase 6. Nothing here is started; the working tree has no partial changes for it.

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
   - Current status: MISSING. The gated real-DB suite is skipped in the normal run (16 tests).
   - Required: set the flag in the CI database job (which already runs the Supabase stack) and provide the anon/service keys if needed.

6. **Reviewer pass on the payment and manage-link code** (reviewer)
   - Run after items 1-4.

## Resume prompt

> Read AGENTS.md, docs/PROGRESS.md and this file. Finish the deferred hardening items in order (captured-wins + reconciliation catch, pending-refund retries, /manage page with OTP fallback, marketing fail-closed gate, PHASE5_INTEGRATION in CI), then run the reviewer on the payment and manage-link code. Keep one writing subagent at a time.

## Known constraints

- No real Razorpay keys: provider behaviour is exercised with the deterministic fake.
- Integration suite needs Docker + local Supabase + `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `PHASE5_INTEGRATION=1`.
