# BladeBook ER diagram

Generated from the **real local database** on 2026-12-10, after `supabase db start`
and `supabase db reset`, by introspecting `pg_catalog` through `psql` inside the
`supabase_db_bladebook` container (tables, columns, constraints, indexes, triggers,
enums).

Current schema: **30 tables**, **41 foreign keys** (39 between `public` tables and
2 to `auth.users`), 18 enum types, RLS enabled on every table.

## How to read this

- There is one Mermaid `erDiagram` per SPEC §5 group. Every table of the group is
  listed with all of its columns.
- A box without columns is a table from another group, shown only because a table
  in this group references it. All FK targets are drawn this way.
- `PK` = primary key, `FK` = foreign key, `UK` = single-column unique constraint.
  Composite and partial unique keys are listed under [Notes](#notes).
- Types are the real Postgres types, shortened: `timestamptz` =
  `timestamp with time zone`, `time` = `time without time zone`, `numeric` =
  `numeric(5,2)` on `commission_rules.commission_percent`.
- Relationship labels are the FK column name. Cardinality follows nullability and
  uniqueness: `||` exactly one, `|o` zero or one, `o{` zero or more.

## People

`customers`, `staff`, `roles`, `consents`

```mermaid
erDiagram
    customers ||--o{ consents : customer_id
    roles ||--o{ staff : role_id

    customers {
        uuid id PK
        uuid auth_user_id FK, UK
        text full_name
        text mobile UK
        text email
        text notes
        timestamptz created_at
        timestamptz updated_at
    }
    staff {
        uuid id PK
        uuid auth_user_id FK, UK
        uuid role_id FK
        text display_name
        text title
        text bio
        text photo_url
        text mobile
        text email
        boolean is_active
        integer sort_order
        timestamptz created_at
        timestamptz updated_at
    }
    roles {
        uuid id PK
        staff_role code UK
        text name
        text description
        timestamptz created_at
    }
    consents {
        uuid id PK
        uuid customer_id FK
        consent_type type
        boolean granted
        text policy_version
        text source
        timestamptz granted_at
        timestamptz revoked_at
        timestamptz created_at
        timestamptz updated_at
    }
```

## Catalogue

`services`, `staff_services`, `working_hours`, `time_off`, `holidays`

```mermaid
erDiagram
    staff ||--o{ staff_services : staff_id
    services ||--o{ staff_services : service_id
    staff |o--o{ working_hours : staff_id
    staff ||--o{ time_off : staff_id
    staff |o--o{ time_off : created_by

    services {
        uuid id PK
        text slug UK
        text name
        text description
        text category
        integer price_paise
        integer duration_minutes
        boolean is_published
        boolean is_active
        integer sort_order
        timestamptz created_at
        timestamptz updated_at
    }
    staff_services {
        uuid staff_id PK, FK
        uuid service_id PK, FK
        timestamptz created_at
    }
    working_hours {
        uuid id PK
        uuid staff_id FK
        smallint weekday
        time opens_at
        time closes_at
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    time_off {
        uuid id PK
        uuid staff_id FK
        timestamptz starts_at
        timestamptz ends_at
        text reason
        uuid created_by FK
        timestamptz created_at
        timestamptz updated_at
    }
    holidays {
        uuid id PK
        date holiday_date UK
        text name
        boolean is_closed
        time opens_at
        time closes_at
        timestamptz created_at
        timestamptz updated_at
    }
```

## Booking

`appointments`, `appointment_services`, `waitlist`, `walkin_queue`

```mermaid
erDiagram
    customers ||--o{ appointments : customer_id
    staff ||--o{ appointments : staff_id
    appointments ||--o{ appointment_services : appointment_id
    services ||--o{ appointment_services : service_id
    customers ||--o{ waitlist : customer_id
    services |o--o{ waitlist : service_id
    staff |o--o{ waitlist : staff_id
    appointments |o--o{ waitlist : offered_appointment_id
    customers |o--o{ walkin_queue : customer_id
    services |o--o{ walkin_queue : service_id
    staff |o--o{ walkin_queue : staff_id

    appointments {
        uuid id PK
        uuid customer_id FK
        uuid staff_id FK
        appointment_status status
        appointment_source source
        timestamptz starts_at
        timestamptz blocked_until
        integer duration_minutes
        integer price_paise
        timestamptz hold_expires_at
        text manage_token_hash UK
        text notes
        text cancel_reason
        timestamptz checked_in_at
        timestamptz started_at
        timestamptz completed_at
        timestamptz cancelled_at
        timestamptz created_at
        timestamptz updated_at
    }
    appointment_services {
        uuid id PK
        uuid appointment_id FK
        uuid service_id FK
        text service_name
        integer price_paise
        integer duration_minutes
        integer quantity
        timestamptz created_at
    }
    waitlist {
        uuid id PK
        uuid customer_id FK
        uuid service_id FK
        uuid staff_id FK
        timestamptz desired_from
        timestamptz desired_to
        waitlist_status status
        timestamptz offer_expires_at
        uuid offered_appointment_id FK
        text notes
        timestamptz created_at
        timestamptz updated_at
    }
    walkin_queue {
        uuid id PK
        uuid customer_id FK
        text guest_name
        text guest_mobile
        uuid service_id FK
        uuid staff_id FK
        walkin_status status
        timestamptz joined_at
        timestamptz called_at
        timestamptz started_at
        timestamptz finished_at
        integer estimated_wait_minutes
        text notes
        timestamptz created_at
        timestamptz updated_at
    }
```

## Money

`payments`, `refunds`, `coupons`, `loyalty_ledger`, `referrals`, `commission_rules`

```mermaid
erDiagram
    payments ||--o{ refunds : payment_id
    customers |o--o{ payments : customer_id
    appointments |o--o{ payments : appointment_id
    customers ||--o{ loyalty_ledger : customer_id
    appointments |o--o{ loyalty_ledger : appointment_id
    customers ||--o{ referrals : referrer_customer_id
    customers ||--o| referrals : referred_customer_id
    staff |o--o{ commission_rules : staff_id
    services |o--o{ commission_rules : service_id

    payments {
        uuid id PK
        uuid appointment_id FK
        uuid customer_id FK
        text provider
        text provider_order_id
        text provider_payment_id UK
        integer amount_paise
        text currency
        payment_status status
        payment_method method
        payment_purpose purpose
        text idempotency_key UK
        jsonb notes
        timestamptz captured_at
        timestamptz failed_at
        timestamptz created_at
        timestamptz updated_at
    }
    refunds {
        uuid id PK
        uuid payment_id FK
        text provider_refund_id UK
        integer amount_paise
        text reason
        refund_status status
        text idempotency_key UK
        timestamptz processed_at
        timestamptz created_at
        timestamptz updated_at
    }
    coupons {
        uuid id PK
        text code UK
        text description
        discount_type discount_type
        integer discount_value
        integer max_discount_paise
        integer min_order_paise
        timestamptz valid_from
        timestamptz valid_until
        integer max_redemptions
        integer redemption_count
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    loyalty_ledger {
        uuid id PK
        uuid customer_id FK
        uuid appointment_id FK
        loyalty_entry_kind kind
        integer points
        text reason
        timestamptz created_at
    }
    referrals {
        uuid id PK
        uuid referrer_customer_id FK
        uuid referred_customer_id FK, UK
        referral_status status
        integer reward_points
        timestamptz qualified_at
        timestamptz rewarded_at
        timestamptz created_at
        timestamptz updated_at
    }
    commission_rules {
        uuid id PK
        uuid staff_id FK
        uuid service_id FK
        numeric commission_percent
        date effective_from
        date effective_to
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
```

## Automation

`automation_rules`, `message_templates`, `notification_outbox`, `delivery_events`, `webhook_events`

```mermaid
erDiagram
    message_templates |o--o{ automation_rules : template_id
    message_templates |o--o{ notification_outbox : template_id
    notification_outbox |o--o{ delivery_events : outbox_id
    customers |o--o{ notification_outbox : customer_id
    appointments |o--o{ notification_outbox : appointment_id

    automation_rules {
        uuid id PK
        text code UK
        text name
        text description
        text trigger_event
        message_channel channel
        uuid template_id FK
        integer timing_offset_minutes
        boolean is_enabled
        timestamptz created_at
        timestamptz updated_at
    }
    message_templates {
        uuid id PK
        text code UK
        text name
        message_channel channel
        text language
        text body
        jsonb variables
        text provider_template_name
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    notification_outbox {
        uuid id PK
        text dedupe_key UK
        uuid customer_id FK
        uuid appointment_id FK
        uuid template_id FK
        message_channel channel
        text recipient
        jsonb payload
        outbox_status status
        timestamptz scheduled_at
        integer attempts
        integer max_attempts
        timestamptz locked_at
        text locked_by
        text last_error
        timestamptz sent_at
        timestamptz created_at
        timestamptz updated_at
    }
    delivery_events {
        uuid id PK
        uuid outbox_id FK
        text provider_event_id UK
        text provider_message_id
        text event_type
        text status
        text error
        timestamptz occurred_at
        jsonb payload
        timestamptz created_at
    }
    webhook_events {
        uuid id PK
        webhook_provider provider
        text event_id
        text event_type
        jsonb payload
        boolean signature_verified
        webhook_status status
        timestamptz processed_at
        text error
        timestamptz received_at
        timestamptz created_at
    }
```

## Operations

`products`, `stock_movements`, `expenses`, `feedback`, `audit_log`, `settings`

```mermaid
erDiagram
    products ||--o{ stock_movements : product_id
    staff |o--o{ stock_movements : staff_id
    staff |o--o{ expenses : created_by
    appointments |o--o| feedback : appointment_id
    customers |o--o{ feedback : customer_id
    staff |o--o{ audit_log : actor_staff_id
    staff |o--o{ settings : updated_by

    products {
        uuid id PK
        text sku UK
        text name
        text description
        integer price_paise
        integer stock_quantity
        integer reorder_level
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    stock_movements {
        uuid id PK
        uuid product_id FK
        integer delta
        stock_movement_reason reason
        text note
        uuid staff_id FK
        timestamptz created_at
    }
    expenses {
        uuid id PK
        text category
        integer amount_paise
        timestamptz spent_at
        text vendor
        text note
        text receipt_url
        uuid created_by FK
        timestamptz created_at
        timestamptz updated_at
    }
    feedback {
        uuid id PK
        uuid appointment_id FK, UK
        uuid customer_id FK
        smallint rating
        text comment
        boolean is_public
        boolean google_review_clicked
        timestamptz created_at
    }
    audit_log {
        bigint id PK
        uuid actor_auth_user_id
        uuid actor_staff_id FK
        text actor_role
        text action
        text entity_table
        text entity_id
        jsonb before
        jsonb after
        inet ip
        text user_agent
        timestamptz created_at
    }
    settings {
        text key PK
        jsonb value
        text description
        timestamptz updated_at
        uuid updated_by FK
    }
```

## Cross-group references

Only foreign keys whose two ends are in different SPEC §5 groups (29 of the 39
public FKs). Intra-group FKs are in the group diagrams above.

```mermaid
erDiagram
    customers ||--o{ appointments : customer_id
    staff ||--o{ appointments : staff_id
    customers ||--o{ waitlist : customer_id
    staff |o--o{ waitlist : staff_id
    customers |o--o{ walkin_queue : customer_id
    staff |o--o{ walkin_queue : staff_id
    services ||--o{ appointment_services : service_id
    services |o--o{ waitlist : service_id
    services |o--o{ walkin_queue : service_id
    staff ||--o{ staff_services : staff_id
    staff |o--o{ working_hours : staff_id
    staff ||--o{ time_off : staff_id
    staff |o--o{ time_off : created_by
    staff |o--o{ commission_rules : staff_id
    customers ||--o{ loyalty_ledger : customer_id
    customers |o--o{ payments : customer_id
    customers ||--o{ referrals : referrer_customer_id
    customers ||--o| referrals : referred_customer_id
    services |o--o{ commission_rules : service_id
    appointments |o--o{ loyalty_ledger : appointment_id
    appointments |o--o{ payments : appointment_id
    customers |o--o{ notification_outbox : customer_id
    appointments |o--o{ notification_outbox : appointment_id
    staff |o--o{ audit_log : actor_staff_id
    staff |o--o{ expenses : created_by
    staff |o--o{ settings : updated_by
    staff |o--o{ stock_movements : staff_id
    customers |o--o{ feedback : customer_id
    appointments |o--o| feedback : appointment_id
```

## Table index

| Table | Purpose | SPEC §5 group |
| --- | --- | --- |
| customers | Customer profiles: unique mobile, optional auth link, contact notes. | People |
| staff | Staff accounts (owner, receptionist, barber) with role, auth link and profile. | People |
| roles | Staff role catalogue. | People |
| consents | Per-customer consent state by type (booking messages, marketing, WhatsApp, SMS, email, data processing). | People |
| services | Bookable service catalogue with price, duration, publication flag and ordering. | Catalogue |
| staff_services | Which staff can perform which service (many-to-many). | Catalogue |
| working_hours | Weekly working hours per staff member. | Catalogue |
| time_off | Staff unavailability blocks; non-overlapping per staff. | Catalogue |
| holidays | Shop holiday dates and special opening hours. | Catalogue |
| appointments | Bookings with status flow, time block, snapshot price/duration, hold expiry and manage token. | Booking |
| appointment_services | Services on a booking, snapshotting name, price and duration. | Booking |
| waitlist | Customer waitlist with a desired time window and an offered appointment. | Booking |
| walkin_queue | Walk-in queue with guest identity and service/staff preferences. | Booking |
| payments | Payment attempts (Razorpay or cash) with idempotency and provider ids. | Money |
| refunds | Refunds against a payment with idempotency and provider refund id. | Money |
| coupons | Discount codes (percent or fixed) with limits and validity. | Money |
| loyalty_ledger | Append-only loyalty points entries. | Money |
| referrals | Referrer to referred customer rewards. | Money |
| commission_rules | Commission percentages per staff/service with effective dates. | Money |
| automation_rules | Automation trigger configuration linked to a message template. | Automation |
| message_templates | Message bodies per channel and language with variable metadata. | Automation |
| notification_outbox | Deduplicated outbound message queue with retry state. | Automation |
| delivery_events | Provider delivery callbacks and outcomes for outbox messages. | Automation |
| webhook_events | Inbound webhook log, deduplicated by provider and event id. | Automation |
| products | Retail products and stock levels. | Operations |
| stock_movements | Stock changes per product with reason and staff. | Operations |
| expenses | Shop expenses with category, amount and optional receipt. | Operations |
| feedback | Post-visit ratings and comments, at most one per appointment. | Operations |
| audit_log | Append-only audit trail of actor, action, entity and before/after JSON. | Operations |
| settings | Key/value shop configuration edited by staff. | Operations |

## Notes

### auth.users references

- `customers.auth_user_id` → `auth.users(id)` and `staff.auth_user_id` →
  `auth.users(id)`: both nullable, `UNIQUE`, `ON DELETE SET NULL`. These are the
  only foreign keys to a non-public schema.
- `audit_log.actor_auth_user_id` is an unconstrained `uuid` (no FK).
- `auth.users` is outside the diagram; the two columns are marked `FK` above.

### Exclusion constraints

- `appointments.no_double_booking`:
  `EXCLUDE USING gist (staff_id WITH =, tstzrange(starts_at, blocked_until) WITH &&)`
  `WHERE status IN ('held', 'confirmed', 'checked_in', 'in_service')`.
  Two active appointments for the same staff member cannot overlap. Requires
  `btree_gist`. Cancelled, expired, completed and no-show rows are outside the
  predicate so they do not block the slot.
- `time_off.time_off_no_overlap`:
  `EXCLUDE USING gist (staff_id WITH =, tstzrange(starts_at, ends_at) WITH &&)`.

### Append-only tables

- `loyalty_ledger` and `audit_log` have a `BEFORE DELETE OR UPDATE` trigger named
  `*_append_only` running `reject_mutation()`, which raises SQLSTATE `23001`.
  Inserts are allowed. A row trigger does not fire on `TRUNCATE`.

### Triggers

- `appointments_validate_range` (BEFORE INSERT/UPDATE of the range columns):
  `blocked_until` must be at least `starts_at + duration_minutes`.
- `appointments_validate_status` (BEFORE INSERT/UPDATE of `status`): a new
  appointment must start as `held`. Allowed transitions:
  `held → confirmed | expired | cancelled`,
  `confirmed → checked_in | cancelled | no_show`,
  `checked_in → in_service | cancelled | no_show`,
  `in_service → completed`.
- `appointments_guard_customer_update`: a signed-in customer may only cancel
  their own appointment (and cannot change its other fields, including `notes`,
  `manage_token`, `cancel_reason` and `cancelled_at`); a barber may only change
  status/progress fields on their own appointments, never money, customer or
  time fields (hardened in migration `20261210090000_security_hardening.sql`).
- `set_updated_at` is attached to all 21 tables that have an `updated_at` column.

### Notable unique constraints and indexes

- `appointments.manage_token`, `payments.idempotency_key`,
  `payments.provider_payment_id`, `refunds.idempotency_key`,
  `refunds.provider_refund_id`, `notification_outbox.dedupe_key`,
  `delivery_events.provider_event_id`, `webhook_events (provider, event_id)`.
- `working_hours (staff_id, weekday, opens_at)` `UNIQUE NULLS NOT DISTINCT`.
- Unique index `commission_rules_key (staff_id, service_id, effective_from)`
  `NULLS NOT DISTINCT`.
- Partial unique index `loyalty_ledger_once_per_visit (customer_id, appointment_id, kind)`
  `WHERE appointment_id IS NOT NULL` (one earn/redeem/adjust entry per visit).
- `feedback.appointment_id` (one feedback per appointment),
  `referrals.referred_customer_id` (one referral per referred customer),
  `consents (customer_id, type)`, `appointment_services (appointment_id, service_id)`,
  and the `staff_services (staff_id, service_id)` composite primary key.
- `customers.mobile`, `customers.auth_user_id`, `staff.auth_user_id`,
  `services.slug`, `coupons.code`, `products.sku`, `roles.code`,
  `message_templates.code`, `automation_rules.code`, `holidays.holiday_date`.

### Notable check constraints

- `appointments_range_valid` (`blocked_until > starts_at`),
  `appointments_duration_positive`.
- `referrals_no_self_referral` (`referrer_customer_id <> referred_customer_id`).
- `loyalty_ledger_points_sign`: earn > 0, redeem/expire < 0, adjust <> 0.
- `feedback_rating_range` (1–5), `waitlist_range_valid`, `time_off_range_valid`,
  `working_hours_weekday_range` (0–6), `working_hours_time_range`.
- `payments_currency_format` (three uppercase letters),
  `payments_amount_positive`, `refunds_amount_positive`.
- `customers_mobile_not_blank` (at least 8 characters).
- `walkin_queue_identified` (`customer_id` or `guest_mobile` present).
- `stock_movements_delta_non_zero`.

### RLS and grants

- Row-level security is enabled on all 30 tables (not `FORCE`), with 1–6 policies
  per table. Grants are least-privilege for `anon`, `authenticated` and
  `service_role`.
- `public.staff_public` is a view (not a table, so it is not in the diagrams):
  public barber columns only (`id`, `display_name`, `title`, `bio`, `photo_url`,
  `is_active`, `sort_order`), granted to `anon` and `authenticated` so the staff
  table itself (mobile, email) stays private (`20261210090000_security_hardening.sql`).
- Public catalogue policies (`services`, `working_hours`, `holidays`) apply to
  both `anon` and `authenticated`, so signed-in customers keep the storefront.

### Observations

- The append-only triggers block row `UPDATE`/`DELETE` but not `TRUNCATE`; an
  owner or superuser can still empty `loyalty_ledger`/`audit_log`.
- `audit_log.actor_staff_id`, `expenses.created_by`, `settings.updated_by` and
  `stock_movements.staff_id` are `ON DELETE SET NULL`, so history loses the actor
  if a staff row is deleted. `audit_log.actor_auth_user_id` has no FK at all.
- `delivery_events.provider_event_id` is unique but nullable, so events without a
  provider id are not deduplicated (Postgres allows multiple NULLs).
