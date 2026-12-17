# WhatsApp message templates for approval

This is the submission document for Meta's WhatsApp template approval (Phase 5, task T5). It
lists every message template that exists in the database seeds today, with the exact seeded
body, the variable order the WhatsApp adapter sends, sample values and approval notes.

Source of truth: the `message_templates` inserts in
`supabase/migrations/20261215110000_payment_automation_reference.sql`,
`supabase/migrations/20261217110000_booking_automation_reference.sql` and
`supabase/migrations/20261217120000_operations_automation_reference.sql`, as amended by
`supabase/migrations/20261217130000_template_closing_text.sql` (closing text after the final
parameter, and the A13 wording fix).
Every entry below comes from a real seeded row; nothing is invented.

- 14 catalogue templates are seeded: A1, A2, A3, A4 (customer + barber), A6, A7 (customer +
  desk), A9, A10 (customer + owner), A22, A12, A13.
- All 14 are `whatsapp` channel and language `en`, are submitted as Meta category
  **utility**, and have `provider_template_name = NULL` today (the category is a Meta
  approval field; the table has no category column).
- No Tamil (`ta`) rows exist yet, although `docs/SHOP.md` lists Tamil and English.
- The English bodies are **provisional** (the migration comments say so). The owner must sign
  off the final wording before submission.

The two rows in `supabase/seed.sql` (`demo_booking_confirmation`, `demo_appointment_reminder`)
are synthetic demo data, inactive, and must never be submitted to Meta. They are excluded.

## How the app maps a template to WhatsApp

1. `message_templates.body` is the local text with named placeholders (`{{customer_name}}`).
   It is used for previews, the delivery log and email fallback.
2. `message_templates.variables` is the ordered JSON array of placeholder names.
3. The WhatsApp adapter (`apps/web/lib/integrations/whatsapp.ts`) sends **positional body
   parameters** (`{"type":"text","text":"..."}`), in exactly the `variables` order, all or
   nothing. It does not send `parameter_name`.
4. Therefore the Meta template must be approved with **positional placeholders**
   `{{1}}`, `{{2}}`, ... in that same order. A named-parameter template would not work with the
   current adapter.
5. `provider_template_name` is the approved Meta template name sent as `template.name`; the
   row's `language` is sent as `template.language.code`.

## Naming convention

`bladebook_<code>_<language>` - for example `bladebook_a1_booking_confirmation_en`.

- Meta names may contain only lowercase letters, digits and underscores, max 512 characters
  (checked against Meta's template docs, 2026-12-17).
- The same name may exist in several languages, so `..._ta` is the Tamil twin of `..._en`.
- The suffix must match the row's `language`, because the adapter sends the row language as
  the Meta language code: `en` for English, `ta` for Tamil (both are supported Meta codes;
  English also has regional variants such as `en_IN`, but the app sends plain `en`).
- After approval, set `message_templates.provider_template_name` to the approved name. Until
  then every WhatsApp send fails as `template_incomplete` (expected before launch).

## Template entries

Each entry shows the exact seeded body, then the variables in send order with a sample value.
The sample values mirror what the code actually puts in the payload (formats such as
`Sat 19 Dec at 10:30 AM`, `₹200`, `+91 95383 29732`).

### Booking and front desk

#### A1 - `a1_booking_confirmation`

- **Rule:** booking confirmed (pay at shop, waitlist claim, or verified payment). Sends details,
  calendar file and manage link.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a1_booking_confirmation_en`

Seeded body:

```text
Hi {{customer_name}}, your HoneyGlow booking is confirmed for {{appointment_time}} with {{staff_name}}. Services: {{services}} ({{amount}}). Manage or cancel: {{manage_url}} {{calendar_line}} Thank you.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | appointment_time | Sat 19 Dec at 10:30 AM |
| 3 | staff_name | Ravi |
| 4 | services | Haircut + Beard trim |
| 5 | amount | ₹200 |
| 6 | manage_url | https://honeyglow.example/my-bookings |
| 7 | calendar_line | Add to calendar: https://honeyglow.example/api/v1/bookings/123/calendar.ics?token=abc123 |

Notes: the body now ends with static text ("Thank you."), so Meta's dangling-parameter rule
is satisfied. `calendar_line` can be an empty string (no manage token), leaving a double
space before the closing sentence. Both URL variables carry links.

#### A2 - `a2_day_before_reminder`

- **Rule:** 24 h before the start; reminder with manage link. Skipped for late bookings.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a2_day_before_reminder_en`

Seeded body:

```text
Hi {{customer_name}}, a reminder of your HoneyGlow appointment: {{appointment_time}} with {{staff_name}}. To confirm, reschedule or cancel open {{manage_url}} Thank you.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | appointment_time | Sat 19 Dec at 10:30 AM |
| 3 | staff_name | Ravi |
| 4 | manage_url | https://honeyglow.example/my-bookings |

Notes: ends with static text ("Thank you."), so `manage_url` is no longer dangling.

#### A3 - `a3_final_reminder`

- **Rule:** 2 h before the start; final reminder with time and map link.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a3_final_reminder_en`

Seeded body:

```text
Hi {{customer_name}}, your HoneyGlow appointment is in 2 hours: {{appointment_time}} with {{staff_name}}. Directions: {{map_url}} See you soon.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | appointment_time | Sat 19 Dec at 10:30 AM |
| 3 | staff_name | Ravi |
| 4 | map_url | https://www.google.com/maps/search/?api=1&query=CNR+School+opposite%2C+Walajapet%2C+Ranipet |

Notes: ends with static text ("See you soon."). The map link is a Google Maps search for the
address (the shop has no verified pin).

#### A4 - `a4_booking_change` (customer)

- **Rule:** reschedule or cancel notice to the customer; replaces the old reminders.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a4_booking_change_en`

Seeded body:

```text
Hi {{customer_name}}, {{change_summary}} Manage it at {{manage_url}} Thank you.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | change_summary | your HoneyGlow booking moved from Wed 17 Dec at 10:30 AM to Sat 19 Dec at 11:00 AM with Ravi. |
| 3 | manage_url | https://honeyglow.example/my-bookings |

Notes: ends with static text ("Thank you."). `change_summary` already ends with a full stop
and is inserted mid-sentence, so the rendered text reads "... with Ravi. Manage it at ...
Thank you.".

#### A4 - `a4_barber_change` (barber/desk)

- **Rule:** reschedule or cancel notice to the barber/desk.
- **Language(s):** en (ta planned). **Category:** utility (operational notice).
- **Provider name:** `bladebook_a4_barber_change_en`

Seeded body:

```text
Hi {{staff_name}}, {{change_summary}} Customer: {{customer_name}}.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | staff_name | Ravi |
| 2 | change_summary | Asha's booking moved from Wed 17 Dec at 10:30 AM to Sat 19 Dec at 11:00 AM. |
| 3 | customer_name | Asha |

Notes: no dangling parameter. This row is also reused for **email** when the barber has no
mobile (channel becomes email at enqueue time); Meta approval is only needed for the WhatsApp
sends.

#### A6 - `a6_waitlist_offer`

- **Rule:** a slot was freed and is offered to the next waitlist entry, with a 15-minute claim
  window.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a6_waitlist_offer_en`

Seeded body:

```text
Hi {{customer_name}}, a chair opened at {{offer_time}}. We are holding it for you until {{claim_deadline}} ({{claim_minutes}} minutes). To claim it, use your waitlist claim link or call {{shop_phone}}.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | offer_time | Sat 19 Dec at 10:30 AM |
| 3 | claim_deadline | Sat 19 Dec at 10:45 AM |
| 4 | claim_minutes | 15 |
| 5 | shop_phone | +91 95383 29732 |

Notes: no dangling parameter; no URL in the body (the claim link is described, not pasted).

#### A7 - `a7_late_alert` (customer)

- **Rule:** 10 minutes past the start with no check-in; a polite note to the customer.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a7_late_alert_en`

Seeded body:

```text
Hi {{customer_name}}, your {{appointment_time}} appointment with {{staff_name}} has started. If you are on your way, call {{shop_phone}} so we keep your chair. To change it: {{manage_url}} Thank you.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | appointment_time | Sat 19 Dec at 10:30 AM |
| 3 | staff_name | Ravi |
| 4 | shop_phone | +91 95383 29732 |
| 5 | manage_url | https://honeyglow.example/my-bookings |

Notes: ends with static text ("Thank you.").

#### A7 - `a7_late_desk_alert` (desk/owner)

- **Rule:** the same late event, alerting the desk/owner so staff can decide no-show.
- **Language(s):** en (ta planned). **Category:** utility (operational notice).
- **Provider name:** `bladebook_a7_late_desk_alert_en`

Seeded body:

```text
Late arrival: {{customer_name}} has not checked in for {{appointment_time}} with {{staff_name}} ({{minutes_late}} min past the start). Decide no-show or call the customer from Today.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | appointment_time | Sat 19 Dec at 10:30 AM |
| 3 | staff_name | Ravi |
| 4 | minutes_late | 12 |

Notes: no dangling parameter, no URL. Sent to owner/receptionist contacts, one row per contact.

#### A9 - `a9_queue_next`

- **Rule:** a walk-in has exactly one person ahead; "you are next".
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a9_queue_next_en`

Seeded body:

```text
Hi {{customer_name}}, you are next in line at HoneyGlow (ticket {{ticket}}). Please come to the counter.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | ticket | W-014 |

Notes: no dangling parameter; no URL. The enqueue payload also carries `position`, which the
body does not use (harmless, but the template does not show the queue position).

#### A10 - `a10_barber_absence` (customer)

- **Rule:** time off was added for a barber; offer another barber or time to each affected
  customer.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a10_barber_absence_en`

Seeded body:

```text
Hi {{customer_name}}, {{staff_name}} is unavailable for your {{appointment_time}} appointment. We can move you to another barber or time: {{manage_url}} or call {{shop_phone}}.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | staff_name | Ravi |
| 3 | appointment_time | Sat 19 Dec at 10:30 AM |
| 4 | manage_url | https://honeyglow.example/my-bookings |
| 5 | shop_phone | +91 95383 29732 |

Notes: no dangling parameter. The rule starts **disabled** (no time-off UI yet), so this
template is not sent in normal operation yet.

#### A10 - `a10_barber_absence_owner` (owner/desk)

- **Rule:** absence summary for the owner/desk, listing affected appointments that could not
  be reached.
- **Language(s):** en (ta planned). **Category:** utility (operational notice).
- **Provider name:** `bladebook_a10_barber_absence_owner_en`

Seeded body:

```text
Barber absence: {{staff_name}} is away {{absence_period}}. {{affected_count}} appointment(s) affected. Needs your attention: {{unresolved_lines}} Please follow up with the affected customers.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | staff_name | Ravi |
| 2 | absence_period | Sat 19 Dec at 10:00 AM to Sat 19 Dec at 2:00 PM |
| 3 | affected_count | 3 |
| 4 | unresolved_lines | Sat 19 Dec at 10:30 AM - Asha: no mobile number |

Notes: ends with static text ("Please follow up with the affected customers.").
`unresolved_lines` is multi-line when several appointments are unresolved (joined with
newlines); verify Meta accepts newlines in a parameter at send time. Rule starts disabled.

#### A22 - `a22_staff_schedule`

- **Rule:** 30 minutes before opening, each barber gets their appointments for the day.
- **Language(s):** en (ta planned). **Category:** utility (operational notice).
- **Provider name:** `bladebook_a22_staff_schedule_en`

Seeded body:

```text
Hi {{staff_name}}, your {{schedule_date}} schedule ({{appointment_count}} appointment(s)): {{schedule_lines}} Have a great day.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | staff_name | Ravi |
| 2 | schedule_date | Sat 19 Dec |
| 3 | appointment_count | 6 |
| 4 | schedule_lines | 10:30 AM Asha (Haircut)<br>11:00 AM Vikram (Beard trim) |

Notes: ends with static text ("Have a great day."). `schedule_lines` is multi-line (one line
per appointment); same newline caveat as A10 owner. In the sample value, `<br>` stands for a
real newline.

### Money

#### A12 - `a12_payment_receipt`

- **Rule:** after a signature-verified payment; the receipt half of A12.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a12_payment_receipt_en`

Seeded body:

```text
Hi {{customer_name}}, we received your payment of {{amount}} for your booking on {{appointment_time}}. Payment reference: {{payment_id}}.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | amount | ₹200 |
| 3 | appointment_time | Sat 19 Dec at 10:30 AM |
| 4 | payment_id | pay_N8x2Example |

Notes: no dangling parameter. Rule is seeded **disabled**; the owner enables it. The
"deposit due / payment link" half of A12 has no template yet (see `docs/BACKLOG.md`).

#### A13 - `a13_refund`

- **Rule:** refund processed or failed; tells the customer the status.
- **Language(s):** en (ta planned). **Category:** utility.
- **Provider name:** `bladebook_a13_refund_en`

Seeded body:

```text
Hi {{customer_name}}, your refund of {{amount}} for the booking on {{appointment_time}} has status {{refund_status}}. Refund reference: {{refund_id}}.
```

| # | Variable | Sample value |
|---|---|---|
| 1 | customer_name | Asha |
| 2 | amount | ₹100 |
| 3 | appointment_time | Sat 19 Dec at 10:30 AM |
| 4 | refund_status | processed |
| 5 | refund_id | rfnd_N8x2Example |

Notes: no dangling parameter. `refund_status` can be `processed`, `failed` or `pending` and
now reads "has status failed" instead of "is failed". Rule is seeded **disabled**.

## Later-phase automations (no template yet)

These automations from `docs/SPEC.md` §7 have no seeded template because they are built in a
later phase (or need no customer message at all). The category column is an expectation only;
Meta decides the final category when a template is written.

| Code | Automation | Phase | Template expectation |
|---|---|---|---|
| A5 | Hold expiry | Phase 3 rule built | No customer message (slot release) - likely never needs a template |
| A8 | No-show policy | Phase 3 rule built | Message not seeded yet; a "deposit required" note is still missing (also for A12) |
| A11 | WhatsApp booking bot | Phase 7 | Menu opener may need templates; replies inside the 24 h service window are free text |
| A14 | Daily cash-up | Phase 7 | Owner message - utility |
| A15 | Thank you and review | Phase 7 | Review request - likely marketing (SPEC assumes it is billed as marketing) |
| A16 | Complaint alert | Phase 7 | Owner alert - utility |
| A17 | Rebooking nudge | Phase 7 | Marketing |
| A18 | Win-back | Phase 7 | Marketing; needs an opt-out line |
| A19 | Birthday or festival | Phase 7 | Marketing; opted-in only, needs an opt-out line |
| A20 | Loyalty | Phase 7 | Stamp/reward update - utility or marketing, decide when written |
| A21 | Referral | Phase 7 | Credit notice - decide when written |
| A23 | Calendar sync | Phase 7 | Internal Google Calendar sync - no WhatsApp template |
| A24 | Low stock | Phase 7 | Owner alert - utility |
| A25 | Weekly report | Phase 7 | Owner report - utility |
| A26 | System watch | Phase 7 | Developer alert; channel and recipient still undefined (`docs/BACKLOG.md`) |

A5, A8, A11 and A14-A21, A23-A26 are exactly the automations not documented above. A12/A13 are
already documented (they came from Phase 4); A1-A4, A6, A7, A9, A10 and A22 from Phase 5.

## How to submit to Meta

1. Sign in to Meta Business Suite / **WhatsApp Manager** with the business account that owns the
   WhatsApp Business Account (WABA) and the shop number (+91 95383 29732). The owner must own
   or be granted access to this account.
2. Open **Message templates** and click **Create template** (or use the Message Templates API
   with the WABA id and a system/business token).
3. Set **category** = *Utility*, **name** = `bladebook_<code>_en`, **language** = *English*
   (`en`). One template per code.
4. Paste the body with **positional placeholders** `{{1}}`...`{{n}}` in the `variables` order
   (Meta's parameter format is positional by default; the adapter sends positional values).
5. Click **Add sample**, then paste the sample values from the table for that template, in the
   same order. Adjust any sample the reviewer flags (for example, the ₹ symbol).
6. Submit and wait (usually under 24 h). Status arrives in WhatsApp Manager, by email and
   through the `message_template_status_update` webhook.
7. After approval, set the row's `provider_template_name` to the approved name. The app sends
   the approved template only; it never falls back to free text.
8. For Tamil, repeat with language `ta` and name `bladebook_<code>_ta`, then insert the `ta`
   rows (none exist yet). The app falls back to English until a ta row is active.

## Submission checklist

- [ ] Variables match `message_templates.variables` order exactly; Meta placeholders are
      sequential `{{1}}`...`{{n}}`, no gaps.
- [ ] Every placeholder has a sample value; sample values are realistic (no `localhost`,
      no private data, no obviously fake tokens that break the sentence).
- [ ] The body does **not start or end** with a parameter. All seeded bodies now end with
      static text (migration `20261217130000_template_closing_text.sql`).
- [ ] Utility templates stay non-promotional: no offers, discounts, upsells or "book again"
      language, or Meta re-categorises the template as marketing.
- [ ] URLs appear only inside variable values, never as raw text in the body; no link
      shorteners. The shop has **no domain yet** (`docs/SHOP.md`), so sample URLs use
      `https://honeyglow.example/...` as a placeholder - replace with the real https domain
      before submitting, or use the shop phone in the wording instead.
- [ ] Language codes are `en` and `ta` (both supported by Meta), matching the row's
      `language` exactly.
- [ ] Body under 1024 characters, and not "too many parameters for the message length"
      (A10 owner is short with 4 variables - watch for that rejection).
- [ ] Category is utility for all 14; there are no marketing templates yet.
- [ ] After approval: `provider_template_name` is set, one test send goes to a developer test
      number (fake notifier in development), never to a real customer.

## OWNER INPUT NEEDED

1. **Final English wording** for all 14 templates - the seeded bodies are provisional.
2. **Tamil translations** for all 14 (language `ta`). No Tamil rows exist today; `docs/SHOP.md`
   lists Tamil and English. A native speaker should translate, keeping the variable order.
3. **Shop domain / booking URL**: none exists. `manage_url`, `map_url` and `calendar_line`
   examples and the real links depend on it. Until then the placeholder domain is used.
4. **Meta Business account and WABA access** for the number 9538329732, plus business
   verification, before any template can be submitted.
5. **A13 wording**: the seeded body now reads "has status {{refund_status}}"; confirm the final
   phrasing.
6. **Closing text**: short closing sentences were added to the seven templates that ended with
   a parameter ("Thank you.", "See you soon.", "Have a great day.", "Please follow up with the
   affected customers."). Confirm or replace them.
7. **Optional footer**: should the shop name/address appear as a footer? Not in the database
   today; a footer is limited to 60 characters.
8. Confirm the phone display stays "+91 95383 29732" in messages.

## Known gaps and open questions

- No `provider_template_name` is set on any row, and no Tamil row exists - both are expected
  before submission but block real sends today.
- The A4 barber template is reused for email; whether barbers should get a separate email
  template is open.
- Newlines in parameter values (A22 schedule lines, A10 owner unresolved lines) have not been
  tested against Meta's current parameter rules; if the send is rejected, join the lines with
  " · " instead.
- The ₹ symbol in the `amount` sample is not in Meta's documented special-character rejection
  list (`#`, `$`, `%`), but it is worth watching during review.
- A1 renders a trailing space when `calendar_line` is empty.
