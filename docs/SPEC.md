# Product and engineering specification

## 1. Role and mission

You are a senior full-stack engineer and product designer. Build BladeBook, a mobile-first website for a barber shop. A customer finds the shop, sees services and prices, books a barber and time slot in under 60 seconds, pays if required, and receives confirmations and reminders automatically. The owner runs the whole day from one dashboard.

Three systems work together: the **Storefront** (attract and inform), the **Booking engine** (slots, queue, payments) and the **Automation engine** (messages, follow-ups, reports). Project facts are in `docs/SHOP.md`. If something important is missing or conflicts, stop and ask instead of guessing.

## 2. Non-negotiable rules

1. **No double booking.** The database itself must reject overlapping appointments for the same barber. A check in application code is not enough.
2. **Server is the source of truth.** Price, duration, availability, discounts and payment status are computed on the server. Never trust values sent by the browser.
3. **No fabricated content.** No invented reviews, ratings, customer counts, awards or photos. Missing content shows a clearly marked placeholder in development and is hidden in production.
4. **Consent first.** Booking messages need an opt-in. Marketing needs a separate, unticked opt-in. Every marketing message can be stopped.
5. **Idempotent automations.** A retry or duplicate webhook must never double-send, double-charge or double-book.
6. **Online payments are confirmed only by a verified webhook** (signature checked), never by the browser redirect. For in-person Cash and UPI receipts, authorized staff attest to money received. The database calculates the remaining balance and records a separate audited desk receipt. Never store card or UPI credentials.
7. **Minimal personal data.** Name and mobile are enough to book. Customers can export or delete their data. Follow India’s Digital Personal Data Protection Act and Rules, checking which duties are in force at launch.
8. **Secure by default.** No secrets in the frontend or repository, validated inputs, rate-limited booking, role-based access, audit log.
9. **Owner stays in control.** Every automation has an on/off switch, editable timing, a message preview and a delivery log.

## 3. Stack (fixed unless you justify a change)

| Layer | Choice |
|---|---|
| Frontend and API | Next.js (App Router), strict TypeScript, Tailwind CSS, shadcn/ui, Zod, TanStack Query |
| Data | Supabase: PostgreSQL, Auth, Storage, row-level security; SQL migrations |
| Jobs | Outbox table in PostgreSQL; pg_cron calls a protected worker endpoint every minute |
| Payments | Razorpay (UPI, cards, payment links, refunds) behind a PaymentProvider interface |
| Messaging | WhatsApp Cloud API, DLT-registered SMS fallback, Resend for email, all behind a Notifier interface |
| Calendar | One-way sync to each barber’s Google Calendar; the database stays authoritative |
| Quality | Vitest, Testing Library, Playwright, ESLint, Prettier, GitHub Actions |
| Hosting | Managed host that permits commercial use (Vercel’s free Hobby plan does not); check current plan limits |

## 4. Repository layout

```
apps/web/
  app/(site)/        public pages and booking flow
  app/(account)/     my bookings by private link
  app/admin/         role-guarded dashboard
  app/api/           route handlers, webhooks, job worker
  lib/domain/        pure logic: slots, pricing, policies, loyalty
  lib/automation/    triggers, scheduler, templates, channels
  lib/integrations/  razorpay, whatsapp, sms, email, calendar
supabase/migrations/
docs/  tests/
```

Domain code is pure and deterministic: no network or database calls, and the current time is passed in, so every rule is testable.

## 5. Data model

| Group | Tables |
|---|---|
| People | customers, staff, roles, consents |
| Catalogue | services, staff_services, working_hours, time_off, holidays |
| Booking | appointments, appointment_services, waitlist, walkin_queue |
| Money | payments, refunds, coupons, loyalty_ledger, referrals, commission_rules |
| Automation | automation_rules, message_templates, notification_outbox, delivery_events, webhook_events |
| Operations | products, stock_movements, expenses, feedback, audit_log, settings |

Store money as integer paise and timestamps in UTC. Snapshot price and duration onto each appointment. The loyalty ledger is append-only. The core guarantee:

```
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE appointments ADD CONSTRAINT no_double_booking
EXCLUDE USING gist (
  staff_id WITH =,
  tstzrange(starts_at, blocked_until) WITH &&
) WHERE (status IN ('held','confirmed','checked_in','in_service'));
```

Status flow: **held → confirmed → checked_in → in_service → completed**. Side exits: expired, cancelled, no_show. Reject any other transition.

## 6. Booking rules (editable settings; proposed defaults)

| Rule | Default |
|---|---|
| Slot step / clean-up buffer | 15 minutes / 5 minutes |
| Book ahead / minimum notice | 30 days / 30 minutes |
| Slot hold while verifying or paying | 5 minutes |
| Free cancel or reschedule | Until 2 hours before |
| Late arrival grace | 10 minutes |
| Deposit | ₹100, required after 2 no-shows in 90 days |
| Upcoming bookings per mobile number | 2 |

- Flow: service → barber or “any available” → time → mobile number → confirm → save private link. Customers can book as guests or sign in with a unique user ID and password. Each account owns a distinct customer record and history even if several use one mobile. Enforce the upcoming limit across all records sharing that mobile. A mobile number is contact information only. For a new contact, both optional opt-ins start unchecked. Guest submissions preserve existing preferences. Signed-in customers can update their own choices. Guests should save a private link before closing the tab.
- If a payment succeeds after its hold expired, re-check the slot. If it is taken, refund automatically and offer other times.
- Walk-ins join by QR code. Estimated wait uses real service durations and never pushes back a booked appointment.

## 7. Automation catalogue (build every one)

### **Booking and front desk**

| # | Automation | Trigger | Action |
|---|---|---|---|
| A1 | Confirmation | Booking confirmed | WhatsApp with details, calendar file, manage link |
| A2 | Day-before reminder | 24 h before | Confirm, Reschedule and Cancel buttons; skip if booked later than this |
| A3 | Final reminder | 2 h before | Time and map link |
| A4 | Change notice | Reschedule or cancel | Tell customer and barber; replace old reminders |
| A5 | Hold expiry | Hold older than 5 min | Release the slot |
| A6 | Waitlist fill | Slot freed | Offer to next in line; 15 min to claim |
| A7 | Late alert | 10 min past start, no check-in | Message customer; alert desk. Staff decide no-show |
| A8 | No-show policy | Second no-show in 90 days | Require deposit next time |
| A9 | Queue update | One person ahead | “You are next” message |
| A10 | Barber absence | Time off added | Offer another barber or time; list unresolved ones for the owner |
| A11 | WhatsApp booking bot | Customer message | Menu for book, change, cancel, prices, hours; hand off to a person. Shop tasks only, not a general AI chatbot |

### **Money**

| # | Automation | Trigger | Action |
|---|---|---|---|
| A12 | Payment and receipt | Deposit due or paid | Payment link; receipt (GST invoice only if registered) |
| A13 | Refund | Eligible cancellation | Refund deposit and send status |
| A14 | Daily cash-up | Closing time | Totals by cash, UPI, card and barber; unpaid list |

### **Retention and marketing**

| # | Automation | Trigger | Action |
|---|---|---|---|
| A15 | Thank you and review | 2 h after completion | Private feedback plus the same Google review link for everyone |
| A16 | Complaint alert | Low private rating | Alert owner to follow up |
| A17 | Rebooking nudge | 21 days, nothing booked | One-tap rebook of the same service and barber |
| A18 | Win-back | 60 days inactive | Offer with expiry date |
| A19 | Birthday or festival | Date, opted-in only | Greeting and coupon |
| A20 | Loyalty | Completed visit | Add stamp; reward on the 10th visit |
| A21 | Referral | Friend’s first paid visit | Credit both; block self-referral |

### **Operations**

| # | Automation | Trigger | Action |
|---|---|---|---|
| A22 | Staff schedule | 30 min before opening | Each barber’s appointments for the day |
| A23 | Calendar sync | Appointment changes | Update Google Calendar |
| A24 | Low stock | Below reorder level | Add to reorder list and alert |
| A25 | Weekly report | Monday morning | Revenue, bookings, no-shows, repeat rate, busy hours |
| A26 | System watch | Failed job, webhook or backup | Alert the developer; show on dashboard |

Never filter who is asked for a public review based on their rating, and never reward reviews: Google’s review policy forbids both.

## 8. Automation engine rules

- Write the event and its outbox row in one database transaction. A worker claims rows safely (`FOR UPDATE SKIP LOCKED`).
- Each message has a unique key (appointment, rule, scheduled time). Re-check status and consent just before sending.
- Retry 3 times with backoff, then fall back to SMS for essential messages only, then show the failure to the owner.
- Marketing: quiet hours 9 PM to 9 AM, at most 2 per customer per month, STOP honoured immediately.
- Development uses a fake notifier and test payment keys. Real customers are never messaged from a test environment.

## Estimated WhatsApp cost

Since 1 October 2026, service replies are charged beyond 1,000 free per number per month. Indian provider rate cards list about ₹0.115 per utility and ₹0.8631 per marketing message, before 18% GST. Example for 600 bookings a month:

| Messages | Count | Cost |
|---|---|---|
| Confirmation and two reminders (utility) | 1,800 | ₹207 |
| Review request (assumed billed as marketing) | 600 | ₹518 |
| Rebooking and offers (marketing) | 200 | ₹173 |
| Total including 18% GST | 2,600 | about ₹1,059 |

This excludes SMS, provider mark-ups and chargeable replies. Check Meta’s current rate card before launch.

## 9. Interface design

Look: a modern classic barbershop. Dark, confident and uncluttered, with real photography. Headings in DM Serif Display, body in DM Sans, 8 px spacing grid, 6 px corners, subtle motion that respects reduced-motion settings.

Palette: Ink #17140F, Cream #F5F0E6, Brass #B8935A, Oxblood #7A2E26, Slate #5C574E.

Use Ink text on Brass buttons and Cream text on Ink or Oxblood. Do not use Brass for small text on Cream.

### **Home page layout** (names, prices and hours are placeholders)

Order: navigation with Book now; hero with Book a slot and Join walk-in queue beside a real shop photo; popular service cards; then appointment selection, gallery, genuine reviews, map, hours, contact.

### **Mobile booking flow** (placeholder content)

Screen 1: choose service. Screen 2: barber and time, then hold the slot. Screen 3: mobile number, summary, reminder opt-in, payment choice, confirm.

## Pages

| Page | Must contain |
|---|---|
| Home | Hero with Book button, popular services, appointment selection, gallery, genuine reviews, map, hours |
| Services | Icons, service names and prices. Published cards open booking. Show times and durations during booking. |
| Former Barbers link | Redirect to Services. Keep barber selection in booking. |
| Gallery | Labelled sample carousel and a separate filterable gallery of customer photos published only with consent |
| Book | Step indicator, live slots, price summary, hold timer |
| My bookings | Private account history or guest visits in this tab, reschedule, cancel, repeat and clear local access |
| Queue | Join, position, estimated wait, shop display screen |
| Contact and policies | Call and WhatsApp buttons, directions, privacy, cancellation, refund, terms |

- Mobile has a fixed bottom bar: Book, Call, Directions. Every screen has loading, empty and error states.
- Accessibility: WCAG 2.1 AA, 44 px touch targets, keyboard use, visible focus.
- Local SEO: HairSalon structured data, unique titles, sitemap, consistent name, address and phone.
- Keep interface text in a message catalogue so a local language can be added.

## 10. Admin dashboard

| Area | Capabilities |
|---|---|
| Today | Timeline per barber, check-in, start, complete, walk-ins, phone bookings |
| Manage | Services, prices, staff, hours, time off, holidays, coupons, gallery |
| Customers | Visit history, preferred style notes, consent status, no-show count |
| Automations | Toggle, timing, template preview, test send, delivery and failure log |
| Money | Payments, refunds, cash-up, expenses, commission, export to CSV |
| Insights | Revenue, chair utilisation, repeat rate, no-show rate, peak hours |

Roles: **owner** (everything), **receptionist** (bookings, queue, payments), **barber** (own schedule, status and desk receipts for assigned appointments). Enforce them on the server and with row-level security.

## 11. API

| Access | Endpoints under /api/v1 |
|---|---|
| Public | services, staff, availability, holds, bookings, queue |
| Guest | A private bearer token authorizes one appointment. No phone lookup or profile access. |
| Customer account | Supabase password login through the account endpoint. An HTTP-only session cookie identifies the user. Appointment reads and changes require ownership. |
| Admin | calendar, catalogue, customers, automations, payments, reports, audit |
| Webhooks | razorpay, whatsapp (signatures verified, events de-duplicated) |
| Internal | jobs/run (secret-protected) |

## 12. Quality gates

- 50 simultaneous requests for one slot produce exactly one booking.
- Unit tests for slots, pricing, policies and loyalty; tests for duplicate and forged webhooks; end-to-end tests for book, pay, reschedule and cancel.
- Lighthouse on mobile: performance 90+, accessibility 95+, SEO 95+. Largest Contentful Paint under 2.5 s.
- Backups with a tested restore, error tracking, health endpoint, migrations run in CI.

## 13. How you work

- One phase at a time. Start by restating scope, assumptions, open questions and a short plan. End with what was built, how to run it, test results and known gaps. Then stop for approval.
- Keep changes small. Log deferred work in `docs/BACKLOG.md` and major decisions in `docs/adr/`.
- Check current official documentation for WhatsApp, payment, SMS and hosting rules. Do not rely on memory.
