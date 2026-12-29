# Build phases

"The master prompt" below means `AGENTS.md` plus `docs/SPEC.md`.

## Phase 1: Foundation and design

Follow the master prompt. Deliver:

- Customer, barber and owner journeys; wireframes of key screens.
- Repository scaffold, design tokens, base components, CI, health endpoint.
- Full schema with migrations, row-level security and the overlap constraint; ER diagram.
- Obviously synthetic seed data, blocked in production. Do not build booking logic yet.

**Acceptance:** a fresh clone runs with documented commands, migrations apply to an empty database, CI passes.

## Phase 2: Public website

Follow the master prompt. Deliver:

- Home, Services, Barbers, Gallery, Contact and policy pages per sections 9 and 12.
- Content loaded from the database; optimised images; local SEO.

**Acceptance:** works from 360 px to desktop, Lighthouse targets met, no invented content.

## Phase 3: Booking engine

Follow the master prompt. Deliver:

- Slot generation, “any barber” assignment, holds, OTP (fake sender until Phase 5), status flow.
- Reschedule, cancel, waitlist and walk-in queue. A5, A8 rules and queue estimates.

**Acceptance:** the 50-request concurrency test passes; breaks, holidays, buffers and closing time are tested.

## Phase 4: Payments

Follow the master prompt. Deliver:

- Razorpay in test mode: deposit, full payment, payment links, refunds, receipts.
- Webhook handling and daily reconciliation; automations A12 and A13.

**Acceptance:** duplicate, forged and late webhooks are handled; no booking is marked paid from the browser.

## Phase 5: Automation engine and booking messages

Follow the master prompt. Deliver:

- Outbox, scheduler, templates, channel adapters, consent checks, delivery log.
- Automations A1 to A4, A6, A7, A9, A10 and A22.
- Template text for each message in a file for approval submission.

**Acceptance:** with a fake clock every trigger fires once at the right time; cancelled appointments send no reminders.

## Phase 6: Admin dashboard

Follow the master prompt. Deliver:

- Section 10 in full, with roles and audit log.
- Replace all seed data screens with real management forms.

**Acceptance:** the owner can run a full day (phone booking, walk-in, check-in, payment, cash-up) without developer help; permission tests pass.

## Phase 7: Retention, bot and operations

Follow the master prompt. Deliver:

- Automations A11, A14 to A21 and A23 to A26.
- Loyalty, referral, coupons, inventory and reports.

**Acceptance:** opted-out customers get no marketing; quiet hours and caps are tested; report totals match the payment records.

## Phase 8: Testing and launch

Follow the master prompt. Deliver:

- Security review against the OWASP Top 10; load test availability and booking.
- Production keys, domain, monitoring, backups, restore drill.
- Runbook, staff guide, launch checklist; soft launch with staff and a few regular customers.

**Acceptance:** every gate in section 12 is met, with a written list of remaining risks.

### HoneyGlow local improvement sequence

The developer selected all ten improvements. 8B is approved. 8C is implemented locally. Stop for review before 8D. Keep the existing demo usable, use disposable test projects, and pause for approval after each group. The local work does not authorize hosting or sending live messages. Production and pilot gates above remain open.

| Group | Agreed improvements | Acceptance |
|---|---|---|
| 8A | 1. Correct the walk-in queue link. 8. Reschedule and cancel from the staff dashboard. | The hero opens the correct destination for each action. Owners and receptionists can find upcoming bookings and change them safely. Barbers cannot. Stale changes and overlaps are rejected. Audit and change notices commit together. |
| 8B | 5. Premium storefront redesign. 6. English and Tamil switching. | Both languages cover the agreed screens, including errors and empty states. Verify layout at 360 px, keyboard access, accurate shop facts and mobile performance. |
| 8C | 2. Live next available slot. 3. Multiple services in one appointment. 4. Quick repeat booking. | Use server availability, eligible staff, combined duration, buffer and pricing. Preselect previous choices, handle unavailable services and revalidate before confirmation. |
| 8D | 7. Cash and UPI collection records. | Audited desk settlement and reconciliation without duplicate entries. Online payment confirmation remains exclusive to verified provider webhooks. |
| 8E | 9. Customer haircut history. | Show authorized visit history, recorded styles and preferences. Only use customer photos with specific permission. |
| 8F | 10. Installable mobile web app. | Verify installation and offline fallback. Keep private information out of caches and require live confirmation for bookings. |

## Suggested schedule

Planning estimates for one developer with an AI agent, 3 to 4 focused hours a day. Approval waiting time is not included.

| Phase | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | Total |
|---|---|---|---|---|---|---|---|---|---|
| Days | 3 | 4 | 6 | 3 | 5 | 6 | 5 | 4 | 36 |

For an earlier launch, ship Phases 1 to 6 and 8 (about 31 days), pull A15 forward, then add the rest of Phase 7.
