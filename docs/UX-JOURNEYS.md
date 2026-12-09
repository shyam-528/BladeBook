# UX journeys and wireframes

**Product:** BladeBook, the storefront, booking and automation system for **HoneyGlow** barber shop,
Walajapet/Ranipet.
**Phase:** 1 (design). This document is the reference for Phase 2 (storefront), Phase 3 (booking) and
Phase 6 (admin dashboard).
**Status:** Draft for owner review. Open questions are collected in §9.

Source of truth, in order: `docs/SPEC.md`, `docs/SHOP.md`, `AGENTS.md`. If this document and the
spec disagree, the spec wins. If a shop fact is missing, this document shows a placeholder instead of
a guess.

---

## 0. How to read this document

### 0.1 Placeholder legend

| Marker | Meaning |
|---|---|
| `[DEV PLACEHOLDER: …]` | Visibly labelled placeholder. Rendered in development only, with a dashed border and the literal label. Never shipped to production. |
| `[PROD HIDDEN]` | The block is removed in production when the real content does not exist. The layout must not reserve an empty hole. |
| `[OWNER INPUT NEEDED: …]` | A shop fact is missing. Ask the owner; never invent it. |
| `[SERVER]` | A value computed or decided by the server: price, duration, availability, hold expiry, payment status, queue estimate. The browser only displays it. |
| `[POLICY TEXT REQUIRED]` | Legal or policy copy that must be written and approved before launch. |

Example values such as `09:00`, `Customer A` or `Barber A` inside wireframes are an
**obviously synthetic layout fixture**, in the same spirit as Phase 1 seed data. They are not real
customers, counts or statistics. No wireframe in this document shows a made-up revenue figure,
customer count, rating, review or photo. Masked numbers are written as `+91 ••••• •••••`.

### 0.2 Wireframe conventions

- Wireframes are drawn for a **360 px** viewport (a common low-end Android width) as narrow
  monospace frames. Every layout must still work at 320 px with 200 % zoom (WCAG 1.4.10 reflow).
- `‹` back, `☰` menu, `[ ]` button or input, `(•)` selected radio, `☑`/`☐` checkbox, `▾` select,
  `···` overflow, `⏱` hold timer.
- Desktop adaptations are described under each wireframe. "Mobile-first" means the 360 px layout is
  the primary design, not a squeezed desktop.
- Dates and times are shown in **Asia/Kolkata**. Money is shown as ₹ and stored as integer paise.

### 0.3 Screen index

Proposed route names are design suggestions; the API surface in SPEC §11 is the fixed contract.

| # | Screen | Proposed route | Phase | Who | SPEC source |
|---|---|---|---|---|---|
| 3.1 | Home | `/` | 2 | public | §9 Pages |
| 3.2 | Services | `/services` | 2 | public | §9 Pages |
| 3.3 | Barbers | `/barbers` | 2 | public | §9 Pages |
| 3.4 | Gallery | `/gallery` | 2 | public | §9 Pages |
| 3.5 | Contact and policies | `/contact`, `/policies/[slug]` | 2 | public | §9 Pages |
| 4.1 | Book, step 1: service | `/book` | 3 | public | §6, §9 |
| 4.2 | Book, step 2: barber, time, hold | `/book` | 3 | public | §6, §9 |
| 4.3 | Book, step 3: OTP, summary, consent, payment | `/book` | 3 | public | §6, §9 |
| 4.4 | Booking confirmed | `/book/confirmed/[token]` | 3 | customer | §6 |
| 5.1 | My bookings | `/account` | 3 | customer | §9 Pages |
| 5.2 | Queue and shop display | `/queue`, `/queue/display` | 3 | customer, shop screen | §6, §9 |
| 5.3 | Reschedule and cancel dialogs | within `/account` | 3 | customer | §6 |
| 6.1 | Admin shell, Today | `/admin` | 6 | owner, receptionist, barber | §10 |
| 6.2 | Manage | `/admin/manage` | 6 | owner | §10 |
| 6.3 | Customers | `/admin/customers` | 6 | owner, receptionist | §10 |
| 6.4 | Automations | `/admin/automations` | 6 | owner | §10 |
| 6.5 | Money | `/admin/money` | 6 | owner, receptionist | §10 |
| 6.6 | Insights | `/admin/insights` | 6 | owner | §10 |
| 6.7 | Settings and audit log | `/admin/settings`, `/admin/audit` | 6 | owner | §10 roles, audit |

---

## 1. Design foundations

### 1.1 Palette

The five tokens come from SPEC §9. No other brand colours are introduced; tints are opacity
variants of these values.

| Token | Hex | Use | Never use for |
|---|---|---|---|
| **Ink** | `#17140F` | Body and heading text, dark surfaces, footer, primary text on Cream and Brass | Text on Oxblood at small sizes |
| **Cream** | `#F5F0E6` | Page background, card surface, text on Ink and Oxblood | — |
| **Brass** | `#B8935A` | Primary button fill (with Ink text), focus ring on dark surfaces, hairlines, active tab underline, small decorative accents | Small text on Cream (≈2.5:1, fails AA) |
| **Oxblood** | `#7A2E26` | Destructive actions, error text on Cream, "closed"/"no-show" accents | Large body-text areas |
| **Slate** | `#5C574E` | Secondary text, captions, placeholder labels, dividers | Critical error text (use Oxblood) |

Approximate contrast pairings (verify with an automated checker before Phase 2 sign-off):

| Pair | Approx. ratio | Verdict |
|---|---|---|
| Ink on Cream | 16:1 | AA and AAA |
| Cream on Ink | 16:1 | AA and AAA |
| Ink on Brass | 6.4:1 | AA normal text |
| Cream on Oxblood | 8.2:1 | AA and AAA |
| Slate on Cream | 6.3:1 | AA normal text |
| Brass on Cream | 2.5:1 | Decoration only, **never text** |

Focus indicator: **2 px Ink ring with 2 px offset on light surfaces**; **2 px Brass ring with 2 px
offset on Ink or Oxblood surfaces**. Both meet the 3:1 non-text contrast requirement against their
adjacent background. Because Brass on Cream is only ≈2.5:1, a Brass-filled button sitting on Cream
carries a 1 px Ink border so its boundary passes 3:1; Brass on Ink needs no border.

### 1.2 Typography

| Role | Font | Mobile 360 px | Desktop |
|---|---|---|---|
| Display / h1 | DM Serif Display 400 | 32/36 | 48/52 |
| Section heading h2 | DM Serif Display 400 | 26/30 | 36/40 |
| Card heading h3 | DM Sans 700 | 18/24 | 20/26 |
| Body | DM Sans 400 | 16/24 | 16/26 |
| Small / meta | DM Sans 400 | 14/20 | 14/20 |
| Label / button | DM Sans 500 | 15/20 | 15/20 |
| Caption | DM Sans 400 | 12/16 | 12/16 |

Rules: inputs are at least 16 px on mobile (prevents iOS zoom). No long text in all caps. Headings
never rely on Brass-on-Cream. Text must survive 30 % expansion for a future Tamil catalogue.

### 1.3 Layout, spacing and shape

- 8 px spacing grid: 4, 8, 12, 16, 24, 32, 48, 64.
- Page gutter 16 px at 360 px, 24 px at 768 px, 32 px at 1200 px.
- Storefront max content width 1200 px; booking flow max 560 px; admin uses the full width.
- Corner radius 6 px (SPEC §9). Cards use a 1 px Ink/12 % border, no heavy shadows.
- Minimum touch target **44 × 44 CSS px**; primary buttons are 48 px tall.
- Mobile bottom bar: 64 px + safe-area inset.
- Admin tables collapse to cards below 768 px; they never scroll horizontally as the only way to
  read data.

### 1.4 Motion

- 120 ms for press/hover, 180 ms for fades and sheets, 240 ms for page-level transitions; ease-out.
- Motion must explain a change (sheet slide, step transition), never decorate an idle screen.
- `prefers-reduced-motion: reduce`: remove transforms and slides, keep a short opacity change or
  nothing. No auto-playing carousel, parallax or looping animation.
- The hold timer does not animate; it is text.

### 1.5 Global chrome

**Mobile header (56 px):** `HoneyGlow` wordmark left, menu button right (44 px). The Book action
lives in the fixed bottom bar, so the header stays uncluttered at 360 px.

**Desktop header (72 px):** wordmark, links (Services, Barbers, Gallery, Contact), and a Brass
**Book now** button.

**Fixed bottom bar (mobile only):**

```
┌────────────────────────────────────────┐
│ [ Book ]  [ Call ]  [ Directions ]      │
└────────────────────────────────────────┘
```

- Present on Home, Services, Barbers, Gallery, Contact/policies, My bookings and Queue.
- Hidden during the booking flow, where a sticky step action bar (summary + hold timer + primary
  CTA) takes its place.
- Absent from the admin dashboard.
- Book is the filled Brass button (Ink text). Call and Directions are outline/text buttons with
  icons and labels, each at least 44 px tall.
- Call opens `tel:`. Directions opens the shop's map link. Both are wired to the shop facts, not to
  hard-coded copies scattered across pages.

**Skip link** is the first focusable element on every page: "Skip to content".

### 1.6 Shared state patterns

Every screen in this document has loading, empty and error states. Shared rules:

- **Loading:** skeleton blocks that match the final layout, wrapped in `aria-busy="true"`. No
  full-screen spinner. Static page copy renders immediately; only data regions show skeletons.
- **Empty:** a short heading, one sentence and one clear action. Never render fake rows, fake
  reviews, fake photos or zero-filled charts that look like real data.
- **Error:** plain-language message, **Retry**, and a support reference (for example a short error
  id). Form input is preserved. No stack traces, no raw provider messages.
- **Stale data:** availability, hold and payment states are never shown as bookable or paid from a
  cache. Re-fetch on focus and before confirming.
- **Success:** inline confirmation plus a focus move to the new heading; use a toast only for
  secondary actions such as "Saved".
- **Permission denied:** explain who can do the action, do not just hide the button.

### 1.7 Booking status vocabulary

| Server status | Customer label | Admin label | Visual treatment |
|---|---|---|---|
| `held` | "Holding your slot" | Held | Outline chip + hold timer |
| `confirmed` | Confirmed | Confirmed | Brass dot + text |
| `checked_in` | Checked in | Checked in | Ink outline chip |
| `in_service` | In the chair | In service | Filled Ink chip, Cream text |
| `completed` | Completed | Completed | Slate outline chip |
| `cancelled` | Cancelled | Cancelled | Slate chip |
| `no_show` | Didn't arrive | No-show | Oxblood outline chip |
| `expired` | Expired | Expired | Slate chip |
| `payment_pending` | Payment not confirmed yet | Payment pending | Brass outline + text |

Status is always conveyed by text plus icon, never by colour alone.

---

## 2. Journeys

Three journeys cover the product. The **receptionist** is a role variant of the owner journey,
not a fourth persona.

### 2.1 Customer journey

**Illustrative persona (not a real customer):** the phone-first regular. A customer in
Walajapet/Ranipet who finds HoneyGlow on Google Maps or WhatsApp, may read Tamil more comfortably
than English, wants a haircut and maybe a beard trim, and books while outside the shop or from home.

**Goal:** get the right service at the right time without waiting or being double-booked.

| # | Stage | What the customer does | Screen | What the system does |
|---|---|---|---|---|
| 1 | Discover | Searches "barber near me", opens a WhatsApp link, or walks past | Home | Shows real shop name, address, hours, phone and a Book CTA. No invented reviews or photos. |
| 2 | Check | Reads services, prices and durations; checks the barber and hours | Services, Barbers, Contact | Prices and durations come from the catalogue; hours from settings. Tuesday is shown as closed. |
| 3 | Choose path | Taps **Book a slot** or **Join walk-in queue** | Home | Both paths are visible in the hero. |
| 4 | Book, step 1 | Picks one or more services | 4.1 | Server returns price and total duration. |
| 5 | Book, step 2 | Picks "any available" or a barber, a date and a time | 4.2 | Server generates slots, creates a 5-minute hold, returns the hold expiry. |
| 6 | Book, step 3 | Enters mobile, verifies OTP, checks the summary, chooses reminder and marketing consent, chooses payment | 4.3 | Server owns the price, hold, deposit rule and booking creation. |
| 7 | Confirm | Sees the confirmation and saves the manage link | 4.4 | A booking confirmation message is sent only if the customer opted in. |
| 8 | Remember | Gets a day-before and a 2-hour reminder, with manage buttons | WhatsApp / My bookings | A2, A3, A4. Skipped if not opted in or if booked later than the reminder. |
| 9 | Arrive | Checks in at the counter, or watches the queue | Queue / admin Today | Check-in moves the status. Queue estimate uses real service durations. |
| 10 | Service | Gets the cut; pays at the shop | In shop | Status moves to in-service then completed. Receipt only if GST registered (it is not). |
| 11 | After | Gets a thank-you/feedback request, a Google review link, a rebooking nudge and loyalty stamp | WhatsApp / My bookings | A15, A17, A20. Marketing only with the separate opt-in. |
| 12 | Manage | Reschedules or cancels from the manage link | 5.1, 5.3 | Free until 2 hours before. Refund follows the shop rule. |

**Pain points to design away:**

- Not knowing the price, the wait or whether the shop is open (Tuesday).
- Being double-booked or arriving to a taken chair.
- An OTP screen that loses the slot or the form on error.
- No confirmation, or reminders arriving after the appointment.
- Being pushed marketing messages after a booking.
- Having to create an account or remember a password.

**Success state:** the customer arrives to a reserved chair, pays the expected price, gets the
service, and can rebook in a few taps. No call was needed and no slot was double-booked.

**Moments that must not fail:** hold creation, OTP verification, confirm, payment webhook, and the
manage link. Each needs an explicit error and recovery path in §4.5.

### 2.2 Barber journey

**Illustrative persona (not a claim about a real person):** Barber A, the only barber listed in
`docs/SHOP.md` today. Works 09:00–18:00 with lunch 13:00–14:00, performs all services, and uses a
phone between customers.

**Goal:** know the day, keep the chair moving, and never serve two people at once.

| # | Stage | What the barber does | Screen | What the system does |
|---|---|---|---|---|
| 1 | Before opening | Opens the link sent 30 minutes before opening | A22 message, admin Today | Sends the barber's day list. |
| 2 | Start of day | Checks the timeline, breaks and first customer | 6.1 | Shows only the barber's own schedule for the barber role. |
| 3 | Customer arrives | Taps **Check in** (or the receptionist does) | 6.1 | Status becomes checked-in; no-shows are flagged after the 10-minute grace. |
| 4 | Start | Taps **Start** | 6.1 | Status becomes in-service; the chair is occupied. |
| 5 | Finish | Taps **Complete** | 6.1 | Status becomes completed; loyalty and follow-ups are queued. |
| 6 | Gap | Accepts the next walk-in when free | 6.1 Queue panel | Estimate recalculates from real durations; booked appointments are never pushed back. |
| 7 | Break or time off | Tells the owner, or sees the break on the day list | Today (owner: Manage) | The owner adds time off in Manage; A10 offers affected customers another barber or time and lists unresolved ones for the owner. |
| 8 | End of day | Reviews completed and any no-shows | 6.1 | Daily cash-up (A14) runs at closing for the owner. |

**Pain points:** unclear "who is next", walk-in pressure while a booked customer is due, phone
calls during a cut, late customers, and a schedule that changes without notice.

**Success state:** the chair is never double-booked, walk-ins are seated fairly, breaks are
respected, and the barber ends the day with every appointment marked correctly.

### 2.3 Owner journey

**Illustrative persona (not a claim about a real person):** the owner of HoneyGlow, often on a
phone, sometimes behind the chair, responsible for money, staff, messages and the shop's reputation.

**Goal:** run the whole day from one dashboard and close it knowing the money matches.

| # | Stage | What the owner does | Screen | What the system does |
|---|---|---|---|---|
| 1 | Morning | Opens Today, checks bookings, absences and open slots | 6.1 | Calendar, walk-ins and phone bookings in one place. |
| 2 | Floor | Takes a phone booking, adds a walk-in, checks a customer in, collects a payment | 6.1, 6.5 | Every action is role-checked and audited. |
| 3 | Catalogue | Updates services, prices, staff, hours, time off, holidays, coupons, gallery | 6.2 | Changes affect availability immediately; forms validate. |
| 4 | People | Looks up a customer's history, style notes, consents and no-show count | 6.3 | Minimal personal data, export/delete on request. |
| 5 | Messages | Turns automations on or off, edits timing, previews a template, checks failures | 6.4 | Every rule has a switch, preview and delivery log. Quiet hours and caps are enforced. |
| 6 | Money | Reviews payments, refunds, expenses, commission and the daily cash-up | 6.5 | CSV export; totals from payment records, never the browser. |
| 7 | Insight | Checks revenue, chair utilisation, repeat rate, no-show rate and peak hours | 6.6 | Server-computed metrics; "not enough data" instead of fake charts. |
| 8 | Close | Confirms the cash-up and the unpaid list | 6.5 | Daily cash-up automation (A14) sends the totals. |
| 9 | Follow-up | Handles unresolved absences or failed messages | 6.1, 6.4 | Failures are visible, not silent. |

**Pain points:** no-shows, double bookings, chasing WhatsApp by hand, cash that does not match,
forgotten follow-ups, too many tools, and staff seeing data they should not.

**Success state:** the owner closes the day with cash-up matched, tomorrow's schedule correct,
failed messages handled, and no customer waiting without an answer.

### 2.4 Journey-to-automation map

| Journey moment | Automations |
|---|---|
| Confirmation, reminders, changes | A1, A2, A3, A4 |
| Hold and waitlist | A5, A6 |
| Late arrivals and no-shows | A7, A8 |
| Queue | A9 |
| Barber absence | A10 |
| WhatsApp bot | A11 |
| Payment, refund, cash-up | A12, A13, A14 |
| After the visit | A15, A16, A17, A18, A19, A20, A21 |
| Operations | A22, A23, A24, A25, A26 |

---

## 3. Public storefront (Phase 2)

Storefront pages use the mobile header, the fixed bottom bar and the DM Serif Display / DM Sans
pairing. All shop facts below come from `docs/SHOP.md`; everything else is marked.

### 3.1 Home

**Purpose:** make the shop feel real in five seconds, show the two ways in (book or walk in), and
give hours, location and contact without scrolling forever.

```
── Home · 360 px ─────────────────────────────────────────
HoneyGlow                                            ☰
──────────────────────────────────────────────────────────
[DEV PLACEHOLDER: real shop hero photo]
[PROD HIDDEN unless a consented photo exists; the
 typographic hero below is used instead]

Haircuts and beard trims.
Walk in or book your chair.                ← DM Serif Display

[ Book a slot ]   [ Join walk-in queue ]
Open now · closes 20:00                    ← [SERVER], Asia/Kolkata
──────────────────────────────────────────────────────────
Popular services                            See all
┌ Haircut ──────────────── ₹200 · 30 min ──────────────┐
│                                            [ Book ]  │
├ Beard trim ───────────── ₹120 · 20 min ──────────────┤
│                                            [ Book ]  │
└──────────────────────────────────────────────────────┘
──────────────────────────────────────────────────────────
Your barber
[DEV: photo]   Barber A
[PROD: “A”]    All services · 9:00–18:00
               Next free: [SERVER]
               [ See barbers ]
──────────────────────────────────────────────────────────
Gallery                                    [PROD HIDDEN]
[DEV PLACEHOLDER: 3 work-photo tiles]
──────────────────────────────────────────────────────────
Reviews                                    [PROD HIDDEN]
[DEV PLACEHOLDER: no reviews yet]
[Never render stars until a real review exists]
──────────────────────────────────────────────────────────
Find us
[DEV PLACEHOLDER: map]
CNR School opposite, Walajapet, Ranipet
Call / WhatsApp: 95383 29732
Mon, Wed–Sun 7:00–20:00 · Tuesday closed
──────────────────────────────────────────────────────────
Footer: Contact · Policies · Language · Privacy
[ Book ]          [ Call ]          [ Directions ]   ← fixed
```

**Desktop adaptation:** hero becomes two columns (copy left, real photo right); services in a
2-up grid; barber card horizontal; gallery 3-up; map and hours side by side; header navigation
with **Book now**. The bottom bar disappears.

**States**

- **Loading:** hero copy and CTAs render immediately; service and barber cards are skeletons;
  map area is a skeleton. Reviews and gallery are absent until loaded.
- **Empty:** if no services exist, hide the popular-services block and show "Services are being
  updated. Call 95383 29732." If no barber exists, hide that block. Reviews and gallery are hidden
  in production when empty. In development, labelled placeholders appear.
- **Error:** section-level message with **Retry**; the hero and contact block stay usable. If
  hours fail to load, show "Hours unavailable right now" rather than a guess.

### 3.2 Services

**Purpose:** answer "what does it cost and how long?" and start a booking from any item.

```
── Services · 360 px ─────────────────────────────────────
‹ Home              Services                        ☰
──────────────────────────────────────────────────────────
Services
Prices and durations for every service.
──────────────────────────────────────────────────────────
[ All services ]        ← chips only when categories exist
──────────────────────────────────────────────────────────
Haircut
₹200 · 30 min                                 [ Book ]
──────────────────────────────────────────────────────────
Beard trim
₹120 · 20 min                                 [ Book ]
──────────────────────────────────────────────────────────
[OWNER INPUT NEEDED: service categories and order]
──────────────────────────────────────────────────────────
[ Book ]          [ Call ]          [ Directions ]   ← fixed
```

**Desktop adaptation:** 2-up cards in a max-1200 px container; category chips stay above the grid.

**States**

- **Loading:** three skeleton rows with the price and Book button shapes.
- **Empty:** "No services are listed right now. Call 95383 29732." No dummy services.
- **Error:** "Services couldn't load." + **Retry**; keep the header and contact.

**Build note:** tapping **Book** opens §4.1 with that service preselected. Price and duration are
displayed from the catalogue; the buffer is operational and is not shown to customers.

### 3.3 Barbers

**Purpose:** show who will cut your hair, what they do, when they work and the next free time.

```
── Barbers · 360 px ─────────────────────────────────────
‹ Home             Barbers                         ☰
──────────────────────────────────────────────────────────
Barbers
[DEV PLACEHOLDER: staff photo]
[PROD: initials avatar if no consented photo]

Barber A
Haircut · Beard trim
Hours 9:00–18:00 · Lunch 13:00–14:00
Working days: [OWNER INPUT NEEDED]
Shop closed Tuesdays
Next free: [SERVER]
[ Book with Barber A ]
──────────────────────────────────────────────────────────
[ Book ]          [ Call ]          [ Directions ]   ← fixed
```

**Desktop adaptation:** card grid; one card today, but the layout must not look broken with one.

**States**

- **Loading:** card skeleton with avatar circle and two text lines.
- **Empty:** "No barbers are listed yet. Call 95383 29732."
- **Error:** "Barbers couldn't load." + **Retry**.
- **No next free slot:** show "No free slot in the next 30 days" and a **Join waitlist** link
  instead of an invented time.

**Build note:** "Next free" comes from the availability endpoint (SPEC §11), never a browser
calculation.

### 3.4 Gallery

**Purpose:** show real work photos, published only with consent. It is not a stock-photo wall.

```
── Gallery · 360 px ─────────────────────────────────────
‹ Home             Gallery                         ☰
──────────────────────────────────────────────────────────
Gallery
Photos are published only with customer consent.
[ All ]  [ Haircut ]  [ Beard ]     ← owner-configured tags
──────────────────────────────────────────────────────────
[DEV PLACEHOLDER: tile]  [DEV PLACEHOLDER: tile]
[DEV PLACEHOLDER: tile]  [DEV PLACEHOLDER: tile]
──────────────────────────────────────────────────────────
[PROD EMPTY]
No photos published yet.
[ See services ]
──────────────────────────────────────────────────────────
[ Book ]          [ Call ]          [ Directions ]   ← fixed
```

**Desktop adaptation:** 3-up masonry-free grid, consistent aspect ratio; lightbox on tap with
keyboard support and focus return.

**States**

- **Loading:** skeleton tiles at the final aspect ratio.
- **Empty:** the production empty state above. The nav item and sitemap entry are hidden while the
  gallery is empty; a direct visit still gets a useful page.
- **Error:** "Photos couldn't load." + **Retry**; per-tile image error shows the alt text on a
  neutral background.

**Content rule:** `docs/SHOP.md` currently says "use random pic". That conflicts with the
no-fabricated-photos rule, so this document treats it as "no real assets supplied yet" and uses
labelled placeholders. See §9, question 3.

### 3.5 Contact and policies

**Purpose:** call, WhatsApp, get directions, check hours, and read the policies before booking or
sharing data.

```
── Contact & policies · 360 px ──────────────────────────
‹ Home        Contact & policies                   ☰
──────────────────────────────────────────────────────────
HoneyGlow
CNR School opposite, Walajapet, Ranipet
+91 95383 29732
[ Call ]      [ WhatsApp ]      [ Directions ]
──────────────────────────────────────────────────────────
[DEV PLACEHOLDER: map]
[PROD: directions link only until the pin is verified]
──────────────────────────────────────────────────────────
Hours
Mon, Wed–Sun      7:00–20:00
Tuesday           Closed
Open now / Closed now                    ← [SERVER]
──────────────────────────────────────────────────────────
Policies
› Cancellation and refund
› Privacy and your data
› Terms
› Payment
──────────────────────────────────────────────────────────
[ Book ]          [ Call ]          [ Directions ]   ← fixed
```

**Policy detail page (one template, `/policies/[slug]`):**

```
── Policy · 360 px ──────────────────────────────────────
‹ Contact         Cancellation & refund           ☰
──────────────────────────────────────────────────────────
Cancellation and refund
• Free cancel or reschedule until 2 hours before.
• Full refund if cancelled 2 hours before.      ← SHOP.md
• Pay at the shop.                              ← SHOP.md
• The shop is not GST registered, so no GST invoice is issued.
[POLICY TEXT REQUIRED: full approved text]
──────────────────────────────────────────────────────────
Last updated: [OWNER INPUT NEEDED]
```

The **Privacy** page summarises: name and mobile are enough to book; booking-message consent and
marketing consent are separate; data can be exported or deleted; marketing can be stopped. The
full text must follow India's DPDP Act and Rules and be reviewed before launch.
The **Terms** and **Payment** pages need owner-approved text; the payment page states "pay at
shop" and explains the ₹100 deposit rule if it applies.

**Desktop adaptation:** two columns, contact info and map on the left, hours and policy list on the
right; policy bodies max 720 px.

**States**

- **Loading:** contact block skeleton; hours and policy list skeleton.
- **Empty:** if a policy is not published: "This policy is being updated. Ask at the shop." plus
  contact buttons. Nothing is invented to fill it.
- **Error:** "Contact details couldn't load." + **Retry**; the phone number remains visible
  because it is a shop fact, not a database-dependent decoration.
- **Map error:** show the address and **Directions** button instead of a broken map.

---

## 4. Booking flow (Phase 3)

### 4.0 Flow model

- Three steps, matching SPEC §9: **1 Service → 2 Time → 3 Confirm**.
- No account or password. The mobile number plus OTP is the identity for this booking and for the
  manage link later.
- Entry points: Home **Book a slot** (no preselection), Services **Book** (service preselected),
  Barbers **Book with …** (barber preselected), and a WhatsApp bot link (A11).
- The URL may carry step and preselection, but never price, duration or availability. Those come
  from the server on every step.
- **Hold:** selecting a slot calls the holds endpoint. The server returns `hold_expires_at`
  (default 5 minutes) and the held staff id. One active hold per booking session; changing the slot
  releases the old hold first. The hold is a database row protected by the exclusion constraint.
- **Hold timer:** the countdown is display only, recalculated from the server expiry on every
  render and when the tab becomes visible again. The server rejects any action on an expired hold.
  The timer is text (`04:59`), never colour alone, and is announced only at one minute and at
  expiry, not every second.
- **Back / refresh:** selections are kept in session state while the hold is alive. If the hold
  is lost, the flow says so and returns to time selection; it never silently books another slot.
- **Consent:** booking-update consent is unticked by default and is not required to book; the
  customer always sees the on-screen confirmation and manage link. Marketing consent is a
  separate, unticked checkbox. No pre-ticked consent boxes.
- **Payment:** pay at shop is the default (`docs/SHOP.md`). The ₹100 deposit appears only when the
  server says the policy applies (after 2 no-shows in 90 days). Razorpay checkout can be opened from
  step 3, but the booking is never marked paid by the browser; only the signature-verified webhook
  does that.
- **Double submit:** the confirm request carries an idempotency key. The button is disabled while
  in flight, and a retry with the same key returns the same booking.

### 4.1 Book, step 1: service

```
── Book · step 1 of 3 · 360 px ──────────────────────────
‹ Cancel                  Book                    ① ② ③
──────────────────────────────────────────────────────────
Step 1 of 3 · Choose service
Pick one or more.
──────────────────────────────────────────────────────────
☑ Haircut
  ₹200 · 30 min
──────────────────────────────────────────────────────────
☐ Beard trim
  ₹120 · 20 min
──────────────────────────────────────────────────────────
[DEV / EMPTY: no services available]
──────────────────────────────────────────────────────────
Total  [SERVER: price · duration]       ← sticky summary
[ Continue ]                            ← disabled until 1 selected
```

- Rows are 48 px tall with the whole row as the target; the checkbox is the state, not the only
  target.
- **Assumption A1:** multiple services per appointment are allowed because the schema has
  `appointment_services`. If the product decides on one service only, the same layout uses radios.
- Price and duration totals are server values; the browser never adds them up.
- Selected services survive Back from step 2.

**States**

- **Loading:** two skeleton rows; Continue disabled; summary shows a skeleton, not ₹0.
- **Empty:** "Booking is unavailable right now. Call 95383 29732." with a Call button.
- **Error:** "Services couldn't load." + **Retry**; selection is preserved on retry.
- **Validation:** Continue is disabled with helper text "Choose at least one service", not a toast.

### 4.2 Book, step 2: barber, time and hold

```
── Book · step 2 of 3 · 360 px ──────────────────────────
‹ Back                    Book                    ① ② ③
──────────────────────────────────────────────────────────
Step 2 of 3 · Barber & time
Barber
[ Any available ]   ← default, recommended
[ Barber A · all services ]
──────────────────────────────────────────────────────────
Date
‹   Today    Thu    Fri    Sat    Sun    Mon    Tue ✕   ›
                                            closed
──────────────────────────────────────────────────────────
Morning
[ 09:00 ]  [ 09:15 ]  [ 09:30 ]  [ 10:45 ]
Afternoon
[ 12:00 ]  [ 12:15 ]  [ 14:30 ]  [ 15:00 ]
Evening
[ 18:00 ]  [ 18:15 ]  [ 18:30 ]
──────────────────────────────────────────────────────────
No times left today.
[ Try another day ]   [ Join waitlist ]
──────────────────────────────────────────────────────────
⏱ Held 04:59 · expires [SERVER]         ← sticky after selection
[ Continue ]
```

- The date strip covers the next 30 days. Tuesdays are disabled and labelled "Closed" from the
  shop hours. Today's slots respect the 30-minute minimum notice.
- Slots are 15-minute steps from the server, already trimmed by service duration, buffers,
  breaks, time off, holidays and existing bookings.
- Slot buttons are 44 px minimum and stay in a wrapped grid at 320 px.
- Disabled slots are visibly disabled and labelled "unavailable" to screen readers; they are not
  removed, so the day does not look randomly incomplete. (A "show only available" default may be
  chosen later; the server response stays the same.)
- "Any available" assigns a barber on the server; the summary in step 3 shows the assigned barber.
- Selecting a slot immediately starts the hold and reveals the timer. Changing the slot releases
  the previous hold.

**States**

- **Loading:** barber cards, date strip and slots as skeletons. Continue disabled.
- **Empty:** "No times left on this day." plus another day and **Join waitlist** (A6). If the shop
  is closed that day: "Closed on Tuesdays." and the next open day is offered.
- **Error:** "Times couldn't load." + **Retry**. Never leave previously loaded slots looking
  bookable while the error is shown.
- **Slot taken between view and hold:** "That time was just taken. Here are the latest times."
  and refresh; the user keeps the selected day.
- **Hold expired:** timer turns to "Hold expired" with Oxblood text and an icon; Continue is
  disabled; slots refresh; "Pick a time again to continue."
- **Hold limit:** if the server refuses a new hold (rate limit), explain and offer waitlist.

### 4.3 Book, step 3: OTP, summary, consent, payment

One scrollable screen, three visual groups. The step indicator stays at ③.

```
── Book · step 3 of 3 · 360 px ──────────────────────────
‹ Back                    Book                    ① ② ③
──────────────────────────────────────────────────────────
Step 3 of 3 · Confirm
⏱ Held 03:41 · expires [SERVER]
──────────────────────────────────────────────────────────
Mobile number
[+91] [ ______________ ]                [ Send OTP ]
──────────────────────────────────────────────────────────
OTP
[ _ ][ _ ][ _ ][ _ ][ _ ][ _ ]        Resend 0:24
[ Verify ]
──────────────────────────────────────────────────────────
Summary
Haircut + Beard trim
Barber A · [day, date] · [time]
[SERVER duration] · [SERVER price]
Deposit due now: [SERVER: ₹0 or ₹100]
Free cancel until 2 hours before.
──────────────────────────────────────────────────────────
Reminders
☐ WhatsApp booking updates
☐ Offers and rebooking messages (optional)
──────────────────────────────────────────────────────────
Payment
(•) Pay at shop
( ) Pay ₹100 deposit now        ← only when required
──────────────────────────────────────────────────────────
[ Confirm booking ]             ← disabled until OTP verified
```

- Mobile field: `type="tel"`, `autocomplete="tel-national"`, 16 px text, +91 fixed, accepts 10
  digits. Send OTP shows a spinner inline, then the OTP group.
- OTP: six single boxes (or one 6-digit input styled as boxes), `inputmode="numeric"`,
  `autocomplete="one-time-code"`, paste supported, auto-advance, backspace moves back. Resend has a
  30-second cooldown and a rate limit message. Errors are inline and specific: wrong code,
  expired code, too many attempts, wait before resending.
- After verification the number is shown as `+91 ••••• ••••• ✓ Change`.
- Summary values are server values, including the assigned barber, date/time in Asia/Kolkata,
  duration, price and deposit. A policy line links to cancellation/refund.
- Consent: two separate checkboxes, both unticked. Marketing is never bundled with booking
  updates. A short line explains that booking updates are optional and the manage link is always
  available.
- Payment: pay at shop is the default. If the deposit is required, the deposit option is shown
  with the reason ("A ₹100 deposit is required after 2 no-shows in 90 days"), and the booking is
  not confirmed until the deposit is paid and the webhook confirms it.
- Confirm is disabled until OTP is verified and, when required, the deposit is paid. It shows an
  inline spinner while creating the booking.

**Payment pending (after Razorpay returns):**

```
Payment
◌ Checking payment…
We will confirm automatically. Do not close this page.
[ Pay again ]     [ Choose another time ]
```

The page polls the booking status. It never shows "Paid" because Razorpay redirected back. If the
webhook says the slot was taken after the hold expired, the server refunds automatically and the
screen offers other times (SPEC §6).

**States**

- **Loading:** OTP send/verify and confirm buttons have inline busy states; the summary keeps its
  last server values.
- **Empty:** if the hold expired before OTP verification, the summary is shown read-only with
  "Your hold expired. Pick a time again." and a button back to step 2.
- **Error, OTP:** invalid, expired, too many attempts, rate-limited resend. The phone number is
  kept.
- **Error, booking:** slot taken → offer times; upcoming limit reached (2 per mobile) → link to
  My bookings; shop closed → call; network lost → "Check your connection" with retry, no double
  booking thanks to the idempotency key.
- **Error, payment:** failed, cancelled, pending too long → "Payment not confirmed. Try again or
  call 95383 29732." The booking is not confirmed and no slot is shown as paid.
- **Permission/validation:** missing phone, invalid OTP format, deposit required but not paid.

### 4.4 Booking confirmed

```
── Booking confirmed · 360 px ──────────────────────────
✓ Booking confirmed
Code: [SERVER]
[day, date] · [time] · Barber A
Haircut + Beard trim · [SERVER price]
[ Add to calendar ]      [ Directions ]
[ Manage booking ]                ← secret link
WhatsApp updates: on / off
[ Book another ]     [ Back to home ]
```

- This page is reachable only with an unguessable token; it must not leak other bookings.
- The manage link is also sent in the WhatsApp message when consented. It can be copied.
- "Add to calendar" downloads an `.ics` file.
- If the customer did not consent, the page says "Save this link to manage your booking. We won't message you."
- **States:** loading (verifying the token), error "This link is invalid or has expired" with a
  path to request a new OTP link, and a cancelled/expired booking variant that offers rebook.

### 4.5 Error and recovery matrix

| Failure | Where | What the user sees | Recovery |
|---|---|---|---|
| Availability request fails | Step 2 | Inline error, no stale slots marked bookable | **Retry** |
| Slot taken before hold | Step 2 | "That time was just taken." | Refreshed slots |
| Hold expires | Steps 2–3 | Text and icon, Continue disabled | Pick a time again |
| OTP wrong | Step 3 | Inline field error | Retry |
| OTP expired or too many attempts | Step 3 | Specific message | Resend after cooldown / wait |
| Payment fails or is cancelled | Step 3 | "Payment not confirmed." | Retry or call |
| Payment succeeds but slot is gone | Step 3 | "That time was taken. We refunded your payment." | Other times |
| Duplicate confirm (double tap, retry) | Step 3 | Same confirmation | Idempotency key |
| Upcoming limit reached | Step 3 | "You already have 2 upcoming bookings." | Manage bookings |
| Network lost | Any | Banner, retry, entered data kept | Retry |
| Shop closed or booking paused | Entry | "Online booking is closed right now." | Call the shop |

---

## 5. Customer account and queue (Phase 3)

### 5.1 My bookings

**Purpose:** see upcoming and past visits, reschedule or cancel, check loyalty and message
preferences, and export or delete personal data. No password: mobile plus OTP.

```
── My bookings · 360 px ───────────────────────────────
HoneyGlow         My bookings                     ☰
──────────────────────────────────────────────────────────
See your bookings
Enter the mobile number you booked with.
[+91] [ ______________ ]          [ Send code ]
A one-time code is sent by WhatsApp or SMS.
No password needed.
──────────────────────────────────────────────────────────
After sign-in
+91 ••••• •••••                              Change
Upcoming
┌ Confirmed · Wed 10 Dec · 10:30 ──────────────────────┐
│ Barber A · Haircut + Beard trim                      │
│ [SERVER price] · Pay at shop                         │
│ [ Reschedule ]        [ Cancel ]                     │
└──────────────────────────────────────────────────────┘
History
› Completed · [date] · Haircut · [SERVER price]   [Rebook]
› Cancelled · [date] · Beard trim
Loyalty
Stamps: [SERVER] · Reward on your 10th visit
[OWNER INPUT NEEDED: reward details]
Messages
Booking updates   [ on ]
Offers            [ off ]
Reply STOP to any marketing message to stop it.
Privacy
[ Export my data ]     [ Request deletion ]
──────────────────────────────────────────────────────────
[ Book ]          [ Call ]          [ Directions ]
```

- The manage link from WhatsApp opens this page already signed in with a short-lived token.
- The same mobile can have at most 2 upcoming bookings (SPEC §6); the page explains the limit
  when the customer tries to book again.
- Loyalty is an append-only ledger; the UI shows the server count, not a locally computed one.
- Export and deletion requests are confirmed and audited; deletion policy is in §3.5 privacy.

**States**

- **Loading:** OTP buttons show inline busy; the list shows card skeletons.
- **Empty:** upcoming: "No upcoming bookings." + **Book a slot**. History: "No past visits yet."
- **Error:** OTP wrong/expired/rate-limited inline; list: "Your bookings couldn't load." +
  **Retry**; expired session: "Please sign in again."
- **Post-action:** after cancel, a banner shows "Cancelled" and the refund status from the server
  (only when a deposit was paid). After reschedule, the new time is shown with a fresh hold-free
  confirmation.
- **Invalid manage link:** "This link is invalid or has expired." + request a new code.

### 5.2 Queue and shop display

**Purpose:** let walk-ins join, see an honest estimate, and let the shop screen show who is being
served next without exposing personal data. Walk-ins join by QR code at the shop (SPEC §6); the QR
opens this page's join form.

```
── Walk-in queue · 360 px ─────────────────────────────
HoneyGlow          Walk-in queue                  ☰
──────────────────────────────────────────────────────────
Open now · estimated wait [SERVER]      ← or Closed
──────────────────────────────────────────────────────────
Join the queue
Name    [ ____________________ ]
Mobile  [+91] [ ______________ ]
☐ WhatsApp queue updates
[ Join queue ]
You get a position and an estimate. Booked
appointments always come first.
──────────────────────────────────────────────────────────
After joining
You are #[SERVER] in line
Estimated wait: [SERVER]
[ Leave queue ]
This is an estimate, not a guarantee.
──────────────────────────────────────────────────────────
[ Book ]          [ Call ]          [ Directions ]
```

**States**

- **Loading:** status and estimate skeletons; join button disabled.
- **Empty:** "No one is waiting." + join form (mobile); "Queue is empty" (shop display).
- **Error:** "Queue updates are paused. Please ask at the counter." + **Retry**. The counter is
  always the fallback.
- **Closed:** "Closed now · opens 7:00" or "Closed all day (Tuesday)." Join is disabled.
- **Joined:** position and estimate, refreshed on focus; "You're next" notification (A9) if
  WhatsApp updates were consented.
- **Left / removed:** "You are no longer in the queue." + **Join again**.

**Shop display screen (`/queue/display`, 16:9 TV):**

```
── Shop display · 16:9 ────────────────────────────────
HoneyGlow                                  10:42 AM
NOW SERVING
┌──────────────────────────────────────────────────────┐
│ Barber A · Ticket [nnn]                              │
└──────────────────────────────────────────────────────┘
NEXT
[ nnn ]     [ nnn ]     [ nnn ]
New walk-ins: estimated wait [SERVER]
Scan to join: [QR]
```

- Ticket numbers only: no names, no phone numbers, no service notes, no prices.
- Large type (viewable from across the room), Cream on Ink, Brass accents, no rapid motion. If
  the queue is empty, a calm "Queue is empty · scan to join" screen.
- The display auto-refreshes; if it loses connection it shows "Display reconnecting…" rather than
  stale positions.

**Display states:** loading ("Starting display…"), empty ("Queue is empty · scan to join"),
error ("Display reconnecting…"), and never a stale position shown as current.

### 5.3 Reschedule and cancel dialogs

**Reschedule:** shows the current booking, reuses the date strip and slot grid from §4.2, requires a
new hold, and shows the policy line "Free until 2 hours before". On success: new date/time and a
confirmation message. If the old slot cannot be released or the new one is taken, nothing changes
and the user sees a specific error.

**Cancel:**

```
Cancel this booking?
Wed 10 Dec · 10:30 · Barber A
Refund due: [SERVER]            ← never computed here
Free cancellation until 2 hours before.
[ Keep booking ]   [ Cancel booking ]   ← Oxblood
```

- The destructive button uses Oxblood with Cream text.
- After the 2-hour cut-off: "This booking can no longer be cancelled online. Call 95383 29732."
- The refund amount and status come from the server (deposit paid, shop refund rule).
- **States:** loading, error (retry, keep the booking), success banner, refund pending/failed.

---

## 6. Admin dashboard (Phase 6)

### 6.0 Shell, access and roles

- `/admin` is role-guarded on the server (Supabase Auth plus row-level security). Hiding a button is
  never the security boundary.
- Desktop: persistent left sidebar with **Today, Manage, Customers, Automations, Money, Insights**,
  then **Settings** and **Audit log**. Header shows the date, shop name and role badge.
- Mobile 360 px: top bar with page title and role; bottom navigation with **Today, Manage, Money,
  More** (More opens a sheet with Customers, Automations, Insights, Settings, Audit). Role changes
  the available items.
- Admin pages never show the public bottom bar.

| Capability | Owner | Receptionist | Barber |
|---|---|---|---|
| Today, all barbers | ✓ | ✓ | own schedule only |
| Phone booking, walk-ins | ✓ | ✓ | ✗ |
| Check in / start / complete | ✓ | ✓ | ✓ own |
| Manage catalogue, staff, hours | ✓ | ✗ | ✗ |
| Customers | ✓ full | ✓ limited | ✗ |
| Automations | ✓ | ✗ | ✗ |
| Money | ✓ | payments only | ✗ |
| Insights | ✓ | ✗ | ✗ |
| Settings, roles, audit log | ✓ | ✗ | ✗ |

```
── Admin shell · desktop ─────────────────────────────
┌──────────────────┬─────────────────────────────────────────┐
│ HoneyGlow        │ Today                 Wed 09 Dec [Owner] │
│ ADMIN            │                                         │
│ ▸ Today          │  page content                           │
│   Manage         │                                         │
│   Customers      │                                         │
│   Automations    │                                         │
│   Money          │                                         │
│   Insights       │                                         │
│   Settings       │                                         │
│   Audit log      │                                         │
└──────────────────┴─────────────────────────────────────────┘
```

**States:** signing in (skeleton), signed out (redirect to login), session expired (sign in again
without losing the page), permission denied (explain the role), load error (retry).

### 6.1 Today

**Purpose:** run the day: see every barber's timeline, check customers in, start and finish
services, add phone bookings and walk-ins, and spot things that need attention.

```
── Today · desktop ───────────────────────────────────
Wed 09 Dec 2026        [ New booking ]  [ Add walk-in ]  [ Search ]
[ All ] [ Barber A ]                    [Refresh: just now]
──────────────────────────────────────────────────────────────
Time    Barber A                 Walk-ins          Needs attention
09:00   Customer A · Haircut     Customer D        [none]
        Confirmed                Waiting [SERVER]
        [ Check in ] [ ··· ]
09:30   Customer B · Beard trim
        Checked in
        [ Start ] [ ··· ]
10:00   Customer C · Haircut
        In service
        [ Complete ] [ ··· ]
──────────────────────────────────────────────────────────────
```

```
── Today · 360 px ─────────────────────────────────────
☰  Today                                   [Owner]
Wed 09 Dec
[ New booking ]   [ Add walk-in ]
[ All ] [ Booked ] [ Walk-in ] [ In chair ]
──────────────────────────────────────────────────────────
09:00  Customer A · Barber A
       Haircut · Confirmed
       [ Check in ]                          ···
──────────────────────────────────────────────────────────
09:30  Customer B · Barber A
       Beard trim · Checked in
       [ Start ]
──────────────────────────────────────────────────────────
Walk-in queue
#[SERVER] · Customer D · waiting [SERVER]
[ Seat next ]                 [ View queue ]
──────────────────────────────────────────────────────────
[ Today ]   [ Manage ]   [ Money ]   [ More ]
```

- Appointment drawer: customer name and masked mobile, services, price, status, source (online,
  phone, walk-in), payment state, and actions: **Check in, Start, Complete, No-show, Reschedule,
  Cancel, Collect payment**.
- No-show is a staff decision after the 10-minute grace; the UI warns, it does not auto-mark.
- New phone booking reuses the booking components, but the database exclusion constraint still
  applies: the owner cannot double-book either.
- Walk-in actions: add, seat next, served, no-show.
- Every status change is audited with who and when.

**States**

- **Loading:** timeline/list skeleton; quick actions disabled.
- **Empty:** "Nothing booked today." + **New booking** and **Add walk-in**. Walk-in panel: "No one waiting."
- **Error:** "Today's schedule couldn't load." + **Retry**; actions are disabled while the
  schedule is stale, with a clear banner.
- **Conflict:** "This appointment changed. Reload to continue." (another staff member acted first).
- **Permission:** barber sees only their column; receptionist cannot open Manage.
- **Offline:** banner "You're offline. Changes aren't saved." Actions are not queued silently and nothing is shown as saved until the server confirms.

### 6.2 Manage

**Purpose:** the catalogue and the shop's operating rules. Owner only.

Tabs: **Services · Staff · Hours · Time off · Holidays · Coupons · Gallery**.

```
── Manage ────────────────────────────────────────────
[ Services ]  Staff   Hours   Time off   Holidays   Coupons   Gallery
──────────────────────────────────────────────────────────
Services                              [ + Add service ]
┌ Haircut ───── ₹200 · 30 min · buffer 5 · Active ────┐
│ [ Edit ]                                            │
├ Beard trim ── ₹120 · 20 min · buffer 5 · Active ────┤
│ [ Edit ]                                            │
└─────────────────────────────────────────────────────┘
```

| Tab | Fields |
|---|---|
| Services | Name, category, price (₹ input, stored as paise), duration, buffer, active, description |
| Staff | Display name, role, photo (consent), services, working hours, breaks, active |
| Hours | Weekly open/close per day; Tuesday closed; validation open < close |
| Time off | Staff, start/end, reason; affected bookings are listed for resolution (A10) |
| Holidays | Date(s), shop-wide closure, note |
| Coupons | Code, type, value, minimum spend, expiry, usage cap, active |
| Gallery | Upload, tag, alt text, consent checkbox (required to publish), publish toggle |

- Money inputs accept rupees but the request and response use integer paise; the conversion is
  server-side.
- Save is optimistic only for non-critical fields; prices, hours and time off show the server's
  result before closing the form.
- Time-off and holiday changes warn about affected bookings before saving.

**States**

- **Loading:** tab skeleton and disabled Save.
- **Empty:** per tab: "No coupons yet." / "No gallery photos yet." with the primary add action.
- **Error:** inline form errors; a failed save keeps the form values; upload errors show the file
  name and reason.
- **Success:** "Saved" inline, and the list reflects the server value.
- **Permission:** owner only; other roles see an explanation, not a dead page.

### 6.3 Customers

**Purpose:** visit history, style notes, consent status and no-show count, with data rights.

```
── Customers ────────────────────────────────────────
Search [ name or mobile ]                  [ + Add ]
┌ Customer A ─────── +91 ••••• ••••• ── Consent: B M ─┐
│ Last visit [SERVER] · No-shows [SERVER]             │
│ [ Open ]                                            │
└─────────────────────────────────────────────────────┘
Detail drawer
Visit history · Upcoming · Preferred style notes
Consent: booking [on/off] · marketing [on/off]
No-shows [SERVER] · [ Export data ] [ Request deletion ]
```

- Consent is shown as text plus chips, never colour only. `B` = booking updates, `M` = marketing.
- Mobile numbers are masked in lists and revealed only when needed; every view is audited.
- Export and deletion are owner actions with confirmation and audit logging (DPDP).

**States**

- **Loading:** list skeleton.
- **Empty:** "No customers yet. They appear after the first booking."
- **Error:** retry; search keeps its text.
- **No search results:** "No customer matches that name or number."
- **Permission:** barber denied; receptionist gets a limited view without export/delete.
- **Action errors:** export failure and deletion request failure are shown with a retry.

### 6.4 Automations

**Purpose:** keep every message rule under the owner's control: on/off, timing, preview, test send
and a delivery log. Owner only.

```
── Automations ──────────────────────────────────────
Quiet hours 21:00–09:00 · Marketing cap 2/month · STOP honoured
[ All ] [ Booking ] [ Money ] [ Retention ] [ Ops ] [ Failures ]
┌ A1 Confirmation ───────────────────────────── On ──┐
│ Trigger: booking confirmed                        │
│ [ Preview ]   [ Delivery log ]                    │
├ A2 Day-before reminder ────────────────────── On ──┤
│ Timing: 24 h before              [ Edit timing ]  │
├ A5 Hold expiry ────────────────────────────── On ──┤
└───────────────────────────────────────────────────┘
Drawer
[ WhatsApp template preview ]
[ On / Off ]   Timing [ ___ ]   [ Test send ]
Delivery log: [status] [time] [channel] [reason]
```

- Every automation in SPEC §7 has a row, grouped by Booking, Money, Retention and Operations.
- Marketing rules show "requires marketing opt-in" and respect quiet hours, the monthly cap and
  STOP.
- Test send in development goes to the fake notifier; in production it requires a number with
  consent and is logged.
- Turning off a critical rule (A1, A2, A3) asks for confirmation and says what customers will miss.

**States**

- **Loading:** rule list skeleton; toggles disabled until loaded.
- **Empty:** filtered empty: "No automations match this filter." If no rules exist at all:
  "No automations configured." with a restore-defaults action only if that is a supported server
  operation.
- **Error:** rules fail to load → retry; toggle failure reverts the switch and shows the reason.
- **Test send:** success ("Sent to [number]") or failure with the provider reason, never a fake
  success.
- **Delivery log empty:** "No messages sent yet."
- **Permission:** owner only.

### 6.5 Money

**Purpose:** payments, refunds, the daily cash-up, expenses, commission and CSV export.

```
── Money ───────────────────────────────────────────
[ Payments ] Refunds   Cash-up   Expenses   Commission   Export
Date range [ Today ▾ ]
──────────────────────────────────────────────────────────
Cash-up · Wed 09 Dec
Cash [SERVER]   UPI [SERVER]   Card [SERVER]   Unpaid [SERVER]
By barber: Barber A [SERVER]
[ Close day ]                         [ Export CSV ]
──────────────────────────────────────────────────────────
Payments
[time] Customer A · Haircut · Cash · [status] · [SERVER]
```

- Payment methods shown are the ones configured in settings;
  `[OWNER INPUT NEEDED: payment methods the shop accepts]`. `docs/SHOP.md` says "pay at shop".
- Closing the day asks for confirmation, locks the cash-up and is audited. Reopening is owner-only
  with a reason.
- Refunds need a reason and permission; the Razorpay status is shown from the server.
- Totals in this screen come from payment records, never from the browser.
- CSV export downloads the selected range and is audit-logged.

**States**

- **Loading:** total cards and table skeletons, never ₹0.
- **Empty:** "No payments today."; cash-up still allows closing with zeros after confirmation.
- **Error:** retry; a failed refund keeps the original payment visible.
- **Pending:** refund or payment pending shows "Pending" and updates from the server.
- **Locked:** cash-up already closed → read-only with a "Reopen" owner action.
- **Permission:** barber denied; receptionist sees payments but not commission/expenses.
- **Export error:** message + retry.

### 6.6 Insights

**Purpose:** show the owner how the shop is doing using real server-computed metrics.

```
── Insights ────────────────────────────────────────
Range [ 7 days ▾ ]   [ All barbers ▾ ]
┌ Revenue ────────────┐ ┌ Chair utilisation ──────┐
│ [SERVER]            │ │ [SERVER]                │
│ [chart]             │ │ [chart]                 │
└─────────────────────┘ └─────────────────────────┘
┌ Repeat rate ────────┐ ┌ No-show rate ───────────┐
│ [SERVER]            │ │ [SERVER]                │
└─────────────────────┘ └─────────────────────────┘
Peak hours
[bar chart]  or  [ Not enough data for this range ]
```

- The five metrics required by SPEC §10: revenue, chair utilisation, repeat rate, no-show rate,
  peak hours.
- Each metric arrives from the reports API with its definition; the UI shows the definition in an
  info tooltip and never recalculates it in the browser.
- Charts are accessible: a table of the same values is available, and colour is not the only
  encoding.

**States**

- **Loading:** card and chart skeletons, no zero-filled charts.
- **Empty:** "Not enough data for this range yet." with a suggestion to try a longer range.
- **Error:** "Insights couldn't load." + **Retry**.
- **Permission:** owner only.

### 6.7 Settings and audit log

**Settings (owner):** shop facts (name, address, phone, hours, holidays), booking rules (slot step,
buffer, book-ahead, minimum notice, hold, cancel window, grace, deposit, max upcoming), payment and
message settings, staff accounts and roles. Hours and shop facts are edited here, not in code.

**Audit log (owner):** read-only list of who changed what and when, filterable by person, entity and
date, with before/after values for sensitive changes (prices, refunds, cash-up, roles, customer
data access). Export is optional and audited.

**States:** loading, empty ("No changes recorded yet"), error retry, permission denied.

---

## 7. Accessibility

Target: **WCAG 2.1 AA** on every customer and admin screen.

### 7.1 Global requirements

- Semantic landmarks (`header`, `nav`, `main`, `footer`), one `h1` per page, logical heading order.
- A skip link ("Skip to content") is the first focusable element.
- Everything works with a keyboard alone: no traps, no hover-only actions. Dialogs and drawers
  trap focus, close on Escape and return focus to the trigger.
- Visible focus everywhere: 2 px Ink ring on light surfaces, 2 px Brass ring on dark surfaces,
  both with a 2 px offset. Never remove the outline without a replacement.
- Minimum target **44 × 44 CSS px** (primary actions 48 px), with enough spacing that adjacent
  targets are not accidentally hit.
- Reflow at 320 px width and 200 % zoom without horizontal scrolling. Admin tables get a card
  view on mobile.
- Text contrast at least 4.5:1; UI boundaries and states at least 3:1. Brass is never small text on
  Cream. Placeholder text uses Slate and labels are always visible.
- Status is never colour alone: text plus icon.
- Images: real photos have meaningful alt text; decorative images use `alt=""`; initials avatars
  have an accessible name. No text baked into images.
- Forms: visible labels, `aria-describedby` for hints and errors, `aria-invalid` on error, an
  error summary after submit, and values preserved on failure.
- Language: `lang="en"` now; Tamil content is wrapped with `lang="ta"` when the catalogue is added.
- Live regions: polite (`role="status"`) for hold warnings, queue updates and toasts; errors are
  announced once, not repeatedly. No announcement of a countdown every second.
- `prefers-reduced-motion` is respected; no flashing (nothing above 3 flashes per second).
- Mobile browsers: inputs are 16 px to prevent zoom on focus; safe-area padding on the bottom bar.

### 7.2 Component-specific notes

| Component | Requirement |
|---|---|
| Booking step indicator | Ordered list, `aria-current="step"`, text "Step 2 of 3" not just dots |
| Date strip | Keyboard scrollable, `aria-current` on the selected day, disabled Tuesdays labelled "Closed" |
| Time slot | 44 px button, accessible name "10:30 AM, available" / "10:30 AM, unavailable", selected state exposed |
| Hold timer | Visible text, `role="timer"` with no live announcements every second; a separate status region announces "1 minute left" and "Hold expired" |
| OTP input | `inputmode="numeric"`, `autocomplete="one-time-code"`, paste supported, each box labelled "Digit 1 of 6", error text tied to the group |
| Consent boxes | Real checkboxes, unticked, label plus policy link, marketing separate |
| Sticky summary / CTA | Does not cover the focused field or the on-screen keyboard; summary is not only visual |
| Bottom bar | `nav` landmark, labelled actions, active state not colour-only, 44 px each |
| Admin timeline | Reading order follows time; appointment cards are buttons with a full accessible name; status changes announced |
| Admin table | Caption, `th` scope, sortable column buttons, card view under 768 px |
| Chart | Accessible data table, direct labels, no colour-only series |
| Toast | Polite, dismissible, never the only place an error appears |
| Dialog | Title and description, destructive action is not the default focus, Escape closes |
| Skeleton | `aria-hidden`; the region has `aria-busy="true"` and a text status |

### 7.3 Time limits and motion

- The 5-minute hold is a time limit: warn at one minute, state clearly what happens on expiry, and
  offer a one-tap restart (pick the time again). Nothing the customer typed is lost.
- OTP expiry has a visible countdown only if useful, plus a resend path.
- Session expiry in admin returns to sign-in without losing the intended page.
- Reduced motion: no slides or transforms; opacity-only transitions or none. The queue display
  never scrolls or flashes rapidly.

### 7.4 Screen-specific checks

- **Booking:** after a step change, focus moves to the step heading and the indicator is
  announced. Hold expiry is announced once. Errors move focus to the first invalid field.
- **Queue:** the estimate is announced on change, not on every poll. Joining and leaving are
  confirmed in text.
- **Shop display:** high contrast at distance, ticket-only, no rapid animation; reconnection state
  is shown.
- **Admin:** role-restricted navigation is still a complete page for that role; denial is
  explained in text.

---

## 8. Content and placeholder rules

### 8.1 Verified shop facts available now

These come from `docs/SHOP.md` and are the only shop facts this document relies on.

| Fact | Value |
|---|---|
| Shop name | HoneyGlow |
| Address | CNR School opposite, Walajapet, Ranipet |
| Phone / WhatsApp | +91 95383 29732 |
| Opening hours | 7:00 AM – 8:00 PM |
| Weekly off | Tuesday |
| Services | Haircut ₹200, 30 min, 5 min buffer; Beard trim ₹120, 20 min, 5 min buffer |
| Team | Barber A: 9:00 AM – 6:00 PM, lunch 1:00 – 2:00 PM, all services |
| Languages | Tamil, English |
| Payment | Pay at shop |
| Refund | Full refund if cancelled 2 hours before |
| GST | Not registered |

The shop-hours versus barber-hours difference is an open question (§9, Q1).

### 8.2 Missing content and how it appears

| Missing | Where | Development | Production |
|---|---|---|---|
| Logo | Header | Wordmark "HoneyGlow" + `[DEV PLACEHOLDER: logo]` | Wordmark only |
| Shop, barber or work photos | Home hero, Barbers, Gallery | Labelled dashed placeholder tiles | Hidden, or initials avatar; never stock or generated photos presented as real |
| Reviews and ratings | Home | `[DEV PLACEHOLDER: no reviews yet]`, no stars | Section hidden |
| Map pin | Home, Contact | Map placeholder | Address + directions link until the pin is verified |
| Barber display name and photo | Barbers, booking | "Barber A", avatar placeholder | Owner-configured; if missing, hide the photo and use a neutral role label |
| Working days | Barbers | `[OWNER INPUT NEEDED]` | Line hidden until configured |
| Policy text | Policies | `[POLICY TEXT REQUIRED]` | Owner-approved text or a "being updated" note |
| Service categories | Services | Flat "All services" list | Owner-configured |
| Loyalty reward | My bookings | `[OWNER INPUT NEEDED]` | Stamps shown; reward line hidden until configured |
| Tamil copy | All | English only | Tamil catalogue when translated |

Rule: a placeholder is always visibly labelled in development and is always removed or replaced
in production. `[OWNER INPUT NEEDED]` and `[POLICY TEXT REQUIRED]` are build-time markers for the
team, never text a customer sees. Missing content never becomes invented content.

### 8.3 Copy and formatting

- Voice: plain, warm and short. No "best in town", no invented awards, no hype.
- English now, Tamil later through the message catalogue. Keep sentences short and allow 30 %
  expansion.
- Money: ₹ with Indian digit grouping (`₹200`, `₹1,200`), from integer paise on the server.
- Dates and times: Asia/Kolkata. Wireframes use 24-hour shorthand for compactness; the shipped
  customer UI uses 12-hour time with AM/PM ("10:30 AM"). Admin uses the same format for
  consistency.
- Phone: `+91 95383 29732` for display, `tel:+919538329732` for the link.
- Never show a count, rating or amount that did not come from the server or `docs/SHOP.md`.

---

## 9. Open questions and assumptions

### Assumptions made in this document

| # | Assumption | Why | If wrong |
|---|---|---|---|
| A1 | Multiple services per booking | `appointment_services` is plural in the schema | Use radio rows; layout unchanged |
| A2 | The fixed bottom bar is hidden during the booking flow | The sticky summary and hold timer need the space | Keep a compact Call action only |
| A3 | Booking-update consent is optional and unticked | Consent must be explicit; the on-screen confirmation and manage link always exist | If messages are mandatory, the consent gate must be explained before the OTP |
| A4 | Walk-ins join the queue by the shop QR/link | SPEC §6 says QR; SPEC §9 says the Queue page has Join | Restrict the join form to the shop network or a staff token |
| A5 | Admin mobile navigation is Today / Manage / Money / More | Six areas do not fit in a 360 px bottom bar | Use a drawer for everything |
| A6 | The shop display shows ticket numbers only | Protects personal data in a public screen | First name plus initial if the owner prefers |
| A7 | Route names are proposed | Only the API surface is specified | Rename routes; screens stay |
| A8 | 12-hour time in the UI | Common in India; wireframes use 24-hour shorthand | Switch the formatter; no layout change |

### Questions for the owner or product

| # | Question | Why it matters |
|---|---|---|
| Q1 | The shop is open 7:00 AM – 8:00 PM but Barber A works 9:00 AM – 6:00 PM. What can a customer actually book, and is there more staff? | Availability and the date strip depend on it |
| Q2 | Which days does Barber A work? The shop is closed Tuesday. | Working hours cannot be guessed |
| Q3 | `docs/SHOP.md` says "use random logo" and "use random pic", but the project forbids fabricated photos. Please supply real assets with consent. | Gallery, hero and barber photos are blocked |
| Q4 | What is the exact map pin or Google Maps location? | Directions and local SEO need a verified pin |
| Q5 | Who writes and approves the privacy, terms, payment and refund policy text, and who reviews DPDP duties? | Required before launch |
| Q6 | Is the ₹100 deposit adjusted against the final bill? | Affects the booking summary and refund copy |
| Q7 | Which payment methods does the shop accept at the counter? | Cash-up and payment labels |
| Q8 | What service categories and display order should Services use? | Category chips and booking grouping |
| Q9 | What is the loyalty reward on the 10th visit, and are referrals active? | My bookings and marketing copy |
| Q10 | Should the interface be English first with Tamil later, or Tamil first? | Message catalogue and content workload |
| Q11 | What is the barber's display name and photo? | Barbers page and booking summary |
| Q12 | Should a public email or social links be shown? | Contact page completeness |
| Q13 | Is a 5-minute hold enough for OTP plus a UPI payment, or should the hold extend during an active payment? | UX risk on slow connections; the server already handles the expired-hold refund case |

