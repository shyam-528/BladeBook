# Phase 8 launch checklist and risk review

**Decision on 2026-12-24 — local use only.** Phase 7 is approved. Phase 8 remains open. The owner confirmed no OTP provider has been approved and requested that the project stay local. No public deployment, production keys, payments, live messages or customer pilot have been arranged.

The [runbook](RUNBOOK.md) covers reproduction and recovery. The [staff guide](STAFF-GUIDE.md) covers a rehearsal. Keep the current demo intact and use disposable local data for all automated writes.

## Evidence against SPEC §12

| Gate | Local result | Remaining evidence |
|---|---|---|
| Project checks | Phase 8A passed lint, strict TypeScript, production build, 2,555 unit tests and 56 Chromium tests. The 17 integration cases skipped by default ran separately. | Run the same checks on the release commit in hosted CI. |
| Availability and slot contention | 50 concurrent reads agreed. 50 simultaneous attempts on the same barber and start produced 1 hold, 49 HTTP 409 SLOT_TAKEN responses and zero 429 or 5xx responses. Fake OTP confirmation left exactly 1 confirmed appointment for that slot. | Repeat against authorized staging through its real rate-limiting proxy. |
| Booking lifecycle | Chromium completed booking, OTP sign-in, moving the appointment, cancelling and reloading the empty upcoming list. Both consent boxes started unchecked. | Rehearse with approved authentication delivery on staging. |
| Payment integrity | 59 fake-provider acceptance checks passed, including duplicate delivery, late events, refunds, receipts and reconciliation. Route and unit suites cover invalid signatures. The customer UI currently offers pay at shop. | Actual Razorpay test-mode checkout, provider delivery and receipt verification remain open. |
| Database and recovery | All 35 migrations applied from scratch. All 18 SQL suites and 17 isolated fake-clock tests passed. A synthetic service restored into a second database with the appointment exclusion constraint and customer RLS present. | Verify hosted roles, permissions, auth, files, retention, recovery time and reconciliation. |
| Health and alerts | Liveness answered 200. A seeded development catalogue answered ready. The production build returned 503 for readiness and OTP without a sender, with no code in the response. Redacted error event tests passed. | Production error collection, alert routing, synthetic outage drill and log review remain open. |
| CI | Workflow now applies migrations, runs all SQL suites, restores a synthetic archive and sets up separate fresh and seeded test stages. Workflow YAML parsed and the shell commands passed syntax checks locally. | Verify a real GitHub Actions run after a developer push. |

The final development rehearsal measured availability p50/p95 of 566/1210 ms and hold p50/p95 of 1131/1458 ms. A separate local production-mode run measured 903/1053 ms and 957/1196 ms respectively and released the sole hold. These are single 50-request batches on a shared laptop. The test uses distinct synthetic client addresses to keep the per-IP quota from hiding database contention. It does not establish hosted capacity.

### Mobile Lighthouse baseline before 8A

One final local production-build run per route using Lighthouse 13.8.0. Targets are performance ≥90, accessibility ≥95, SEO ≥95 and largest contentful paint below 2.5 seconds.

| Route | Performance | Accessibility | SEO | LCP |
|---|---:|---:|---:|---:|
| / | 100 | 100 | 100 | 0.939 s |
| /book | 98 | 100 | 100 | 0.765 s |
| /services | 100 | 100 | 100 | 0.764 s |
| /barbers | 100 | 100 | 100 | 0.760 s |
| /contact | 100 | 100 | 100 | 0.759 s |
| /gallery | 100 | 100 | 100 | 0.761 s |

Repeat on the final domain with real, consented images, caching and network conditions. Check keyboard and screen-reader behavior manually.

## Security review

This is a code and functional review using the [OWASP Top 10 for 2025](https://top10.owasp.org/2025/0x00_2025-Introduction/). It does not certify a hosted deployment.

| Category | Local evidence | Remaining risk or action |
|---|---|---|
| A01 Broken access control | SQL RLS checks, staff-role browser tests and customer sessions. | Review hosted grants, staff assignments, privileged access and offboarding. Never load demo logins on a hosted shop. |
| A02 Security misconfiguration | Response headers block framing, MIME sniffing and referrer disclosure. The CSP restricts embedding, base URLs and objects. | Configure TLS, canonical origin, a trusted proxy that replaces forwarded addresses, request budgets and a tested script policy. The current CSP does not restrict scripts. |
| A03 Software supply chain failures | Frozen pnpm installs and read-only CI repository permission. | Review dependencies, transitive updates and action pins before release. |
| A04 Cryptographic failures | OTP digests, signed sessions, separate purposes and webhook signature verification. | Require HTTPS, protected storage, scoped credentials and tested rotation. Keep private links and codes out of logs. |
| A05 Injection | Validation schemas and parameterized Supabase calls on the reviewed booking paths. | Review new SQL functions, exports and provider data handling before release. |
| A06 Insecure design | Server pricing, hold expiry and database exclusion are covered by unit, SQL and contention checks. | Address cash settlement, payment event ordering and refund retries before enabling paid flows. |
| A07 Authentication failures | OTP purposes, attempt limits and lifetime checks. Missing delivery fails before creating an OTP. Development codes no longer appear in notifier logs. | Approved sender, provider error handling, account recovery and concurrent attempt accounting remain release work. |
| A08 Software or data integrity failures | Signed webhook text preserved, malformed UTF-8 rejected, 1 MiB local byte budget enforced even without Content-Length. SQL checks and restore drill run on disposable data. | Check provider payload sizes against the cap, monitor 413 responses and test signed redelivery. Verify hosted grants after restore. |
| A09 Logging and alerting failures | Request errors emit fixed categories. Existing admin audit and delivery logs support investigation. | Attach monitoring, redact platform logs and traces, choose recipients and run an alert drill. |
| A10 Mishandling of exceptional conditions | Unavailable settings, empty or mismatched catalogue and delivery outage report 503. Invalid and oversized webhook requests return controlled responses. | Test real provider timeouts, reconciliation and recovery under partial outages. |

## Before a staff pilot

- [ ] Owner approves a change from local-only operation. Agree on commercial hosting, project region, domain, access, costs and recovery objectives. Check the [hosting terms](https://vercel.com/legal/terms) if considering Vercel.
- [ ] Resolve staff availability, prices, deposit rules, late cancellations, refunds, privacy, deletion and retention. Review outstanding [owner questions](PROJECT-HANDOFF.md#8-open-questions-for-the-owner) and [backlog](BACKLOG.md). Close critical payment issues or keep online payments disabled.
- [ ] Provision separate staging and production projects without demo data. Verify HTTPS, redirects, canonical origin, database grants, trusted proxy behavior and least-privilege staff accounts. Configure only approved provider settings in the hosting secret manager. Keep actual values out of source control, chat and handoff notes.
- [ ] Select and implement approved OTP delivery. For bulk SMS review [TRAI sender requirements](https://www.trai.gov.in/advice-to-senders/) for registration, headers and templates. For WhatsApp follow the [Business Messaging Policy](https://business.whatsapp.com/policy) for permission, templates and opt-outs. Test delivery failures and recovery for booking and sign-in. A phone number alone does not configure delivery.
- [ ] Verify independent marketing permission, STOP handling, approved templates and job scheduling. Review [Razorpay signature and retry guidance](https://razorpay.com/docs/webhooks/validate-test/) and complete test-mode verification before enabling payments. A browser callback never marks a payment paid.
- [ ] Collect hosted CI, Lighthouse, monitoring and restore evidence. Assign an incident lead and confirm how staff switch to callback requests. Get explicit go-ahead for each pilot stage.

## Staged rehearsal and stop conditions

1. Staff rehearse the [guide](STAFF-GUIDE.md) with synthetic data. Check the owner, receptionist and barber views, two people choosing one slot, an expired hold, a change, a cancellation and day-end discrepancies. Record failures with timestamps and anonymized references.
2. After the owner authorizes live use and the gates above pass, invite a few consenting regular customers. Observe confirmation and cancellation on their own devices. Compare the schedule, provider records and message log at day end.
3. Stop new bookings for a double booking, delivery outage, access leak, duplicate charge or message, unexplained payment difference or loss of monitoring. Follow the [incident runbook](RUNBOOK.md#alerts-and-incident-response). Record outcome, owner decision and date before expanding access.

**Pilot status** — staff and customers have not participated. No sign-off yet.
