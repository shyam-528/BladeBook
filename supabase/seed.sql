-- BladeBook demo seed data: obviously synthetic, local development only.
--
-- Never run this against a hosted (production) database. Two independent guards:
--   1. The only supported entry point is `pnpm db:seed` (scripts/seed.mjs). It
--      refuses when NODE_ENV=production or the target URL is not localhost.
--   2. This file refuses to run unless the session has `app.seed_allowed = 'local'`,
--      which the runner sets only after its own checks pass. A manual
--      `psql -f supabase/seed.sql` on production therefore writes nothing.
--
-- `supabase/config.toml` keeps [db.seed] disabled on purpose: `supabase db reset`
-- must never execute this file implicitly. Run `pnpm db:reset` then `pnpm db:seed`.
--
-- Everything below is fake: names start with "Demo"/"Test", emails use the
-- reserved example.test domain, phones are all-zero placeholders. The two
-- services are HoneyGlow's real catalogue (docs/SHOP.md); everything else is
-- synthetic. No reviews, ratings or statistics are seeded.
--
-- Staff sign-in accounts (Phase 6) are seeded into Supabase Auth so the admin
-- dashboard can be exercised locally: demo.owner@example.test,
-- demo.receptionist@example.test and demo.barber.a@example.test, all with the
-- development-only password "demo-password-123". They are inserted directly
-- into auth.users/auth.identities with a crypt() hash because this file already
-- runs as the postgres superuser inside the local container and is refused in
-- production by the guards above. Never reuse this password anywhere real.
--
-- Executed as the postgres superuser inside the local Supabase container, so
-- RLS is bypassed by design (there is no end-user JWT).

do $$
begin
  if current_setting('app.seed_allowed', true) is distinct from 'local' then
    raise exception
      'Refusing to seed: app.seed_allowed is not ''local''. Use pnpm db:seed against the local Supabase stack.';
  end if;
end;
$$;

do $$
begin
  if exists (select 1 from public.settings where key = 'demo_seed') then
    raise exception 'Demo seed data is already present; run pnpm db:reset first.';
  end if;
end;
$$;

begin;

-- People ---------------------------------------------------------------------
-- roles (owner, receptionist, barber) are reference data already inserted by
-- migration 20261209090100_people.sql; the demo staff reference them.

-- Staff auth users (Supabase Auth). Inserted directly because the seed runs as
-- the local postgres superuser and must not need the service-role key. The
-- identities row is what the email/password provider expects; the password is
-- hashed with pgcrypto exactly as GoTrue verifies it. Development only: see the
-- header and the production guards above.
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
   raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change)
values
  ('00000000-0000-0000-0000-000000000000',
   'd0000000-0000-4000-8000-000000000101', 'authenticated', 'authenticated',
   'demo.owner@example.test',
   extensions.crypt('demo-password-123', extensions.gen_salt('bf')), now(),
   '{"provider": "email", "providers": ["email"]}', '{"display_name": "Demo Owner"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000',
   'd0000000-0000-4000-8000-000000000102', 'authenticated', 'authenticated',
   'demo.receptionist@example.test',
   extensions.crypt('demo-password-123', extensions.gen_salt('bf')), now(),
   '{"provider": "email", "providers": ["email"]}', '{"display_name": "Demo Receptionist"}',
   now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000',
   'd0000000-0000-4000-8000-000000000103', 'authenticated', 'authenticated',
   'demo.barber.a@example.test',
   extensions.crypt('demo-password-123', extensions.gen_salt('bf')), now(),
   '{"provider": "email", "providers": ["email"]}', '{"display_name": "Demo Barber A"}',
   now(), now(), '', '', '', '');

insert into auth.identities
  (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values
  ('d0000000-0000-4000-8000-000000000101', 'd0000000-0000-4000-8000-000000000101',
   '{"sub": "d0000000-0000-4000-8000-000000000101", "email": "demo.owner@example.test", "email_verified": true, "phone_verified": false}',
   'email', now(), now(), now()),
  ('d0000000-0000-4000-8000-000000000102', 'd0000000-0000-4000-8000-000000000102',
   '{"sub": "d0000000-0000-4000-8000-000000000102", "email": "demo.receptionist@example.test", "email_verified": true, "phone_verified": false}',
   'email', now(), now(), now()),
  ('d0000000-0000-4000-8000-000000000103', 'd0000000-0000-4000-8000-000000000103',
   '{"sub": "d0000000-0000-4000-8000-000000000103", "email": "demo.barber.a@example.test", "email_verified": true, "phone_verified": false}',
   'email', now(), now(), now());

-- is_bookable: only Demo Barber A takes appointments. The demo owner and
-- receptionist are active staff but must not appear in the public Barbers
-- directory (an owner may cut hair, so this is a flag, not a role check).
-- auth_user_id links each staff row to its seeded Supabase Auth user.
insert into public.staff
  (id, auth_user_id, role_id, display_name, title, mobile, email, sort_order, is_bookable)
values
  ('d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000101',
   (select id from public.roles where code = 'owner'),
   'Demo Owner', 'Owner', '+910000000001', 'demo.owner@example.test', 0, false),
  ('d0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000102',
   (select id from public.roles where code = 'receptionist'),
   'Demo Receptionist', 'Receptionist', '+910000000002', 'demo.receptionist@example.test', 1, false),
  ('d0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000103',
   (select id from public.roles where code = 'barber'),
   'Demo Barber A', 'Barber', '+910000000003', 'demo.barber.a@example.test', 2, true);

insert into public.customers (id, full_name, mobile, email, notes) values
  ('d0000000-0000-4000-8000-000000000011', 'Test Customer 1', '+910000000011',
   'test.customer1@example.test', 'Synthetic demo customer - not a real person'),
  ('d0000000-0000-4000-8000-000000000012', 'Test Customer 2', '+910000000012',
   'test.customer2@example.test', 'Synthetic demo customer - not a real person'),
  ('d0000000-0000-4000-8000-000000000013', 'Test Customer 3', '+910000000013',
   'test.customer3@example.test', 'Synthetic demo customer - not a real person');

insert into public.consents (id, customer_id, type, granted, granted_at, source, policy_version)
values ('d0000000-0000-4000-8000-000000000091', 'd0000000-0000-4000-8000-000000000011',
        'booking_messages', true, now(), 'demo_seed', 'demo-1');

-- Catalogue ------------------------------------------------------------------
-- HoneyGlow's real menu (docs/SHOP.md): Haircut Rs 200 / 30 min, Beard trim Rs 120 / 20 min.

insert into public.services (id, slug, name, price_paise, duration_minutes, is_published, sort_order)
values
  ('d0000000-0000-4000-8000-000000000021', 'haircut', 'Haircut', 20000, 30, true, 1),
  ('d0000000-0000-4000-8000-000000000022', 'beard-trim', 'Beard trim', 12000, 20, true, 2);

insert into public.staff_services (staff_id, service_id) values
  ('d0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000021'),
  ('d0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000022');

-- Shop hours from docs/SHOP.md: 7am-8pm, Tuesday weekly off (weekday 2 omitted).
insert into public.working_hours (staff_id, weekday, opens_at, closes_at) values
  (null, 0, '07:00', '20:00'), -- Sunday
  (null, 1, '07:00', '20:00'), -- Monday
  (null, 3, '07:00', '20:00'), -- Wednesday
  (null, 4, '07:00', '20:00'), -- Thursday
  (null, 5, '07:00', '20:00'), -- Friday
  (null, 6, '07:00', '20:00'); -- Saturday

-- Barber A works 9-6 with a 1-2 lunch break (docs/SHOP.md), every open day.
insert into public.working_hours (staff_id, weekday, opens_at, closes_at)
select barber.id, days.weekday, shifts.opens_at, shifts.closes_at
from public.staff barber
cross join (values (0::smallint), (1), (3), (4), (5), (6)) as days(weekday)
cross join (values (time '09:00', time '13:00'), (time '14:00', time '18:00')) as shifts(opens_at, closes_at)
where barber.id = 'd0000000-0000-4000-8000-000000000003';

-- Booking --------------------------------------------------------------------
-- Appointments must be inserted as 'held' (status-flow trigger) and then moved
-- through the allowed transitions. Slots are on different days, so the
-- no_double_booking exclusion constraint is never violated.

insert into public.appointments
  (id, customer_id, staff_id, source, starts_at, blocked_until, duration_minutes, price_paise, notes)
values
  ('d0000000-0000-4000-8000-000000000031', 'd0000000-0000-4000-8000-000000000011',
   'd0000000-0000-4000-8000-000000000003', 'phone',
   date_trunc('day', now()) + interval '2 days 10 hours',
   date_trunc('day', now()) + interval '2 days 10 hours 35 minutes',
   30, 20000, 'Demo appointment - confirmed (synthetic)'),
  ('d0000000-0000-4000-8000-000000000032', 'd0000000-0000-4000-8000-000000000012',
   'd0000000-0000-4000-8000-000000000003', 'walk_in',
   date_trunc('day', now()) - interval '1 day' + interval '11 hours',
   date_trunc('day', now()) - interval '1 day' + interval '11 hours 25 minutes',
   20, 12000, 'Demo appointment - completed (synthetic)'),
  ('d0000000-0000-4000-8000-000000000033', 'd0000000-0000-4000-8000-000000000013',
   'd0000000-0000-4000-8000-000000000003', 'online',
   date_trunc('day', now()) - interval '3 days' + interval '15 hours',
   date_trunc('day', now()) - interval '3 days' + interval '15 hours 35 minutes',
   30, 20000, 'Demo appointment - cancelled (synthetic)');

update public.appointments set status = 'confirmed'
where id = 'd0000000-0000-4000-8000-000000000031';

update public.appointments set status = 'confirmed'
where id = 'd0000000-0000-4000-8000-000000000032';
update public.appointments set status = 'checked_in', checked_in_at = starts_at
where id = 'd0000000-0000-4000-8000-000000000032';
update public.appointments set status = 'in_service', started_at = starts_at + interval '5 minutes'
where id = 'd0000000-0000-4000-8000-000000000032';
update public.appointments set status = 'completed', completed_at = starts_at + interval '25 minutes'
where id = 'd0000000-0000-4000-8000-000000000032';

update public.appointments
set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Demo data: cancelled by customer'
where id = 'd0000000-0000-4000-8000-000000000033';

insert into public.appointment_services
  (appointment_id, service_id, service_name, price_paise, duration_minutes)
values
  ('d0000000-0000-4000-8000-000000000031', 'd0000000-0000-4000-8000-000000000021', 'Haircut', 20000, 30),
  ('d0000000-0000-4000-8000-000000000032', 'd0000000-0000-4000-8000-000000000022', 'Beard trim', 12000, 20),
  ('d0000000-0000-4000-8000-000000000033', 'd0000000-0000-4000-8000-000000000021', 'Haircut', 20000, 30);

insert into public.waitlist
  (id, customer_id, service_id, staff_id, desired_from, desired_to, status, notes)
values
  ('d0000000-0000-4000-8000-000000000041', 'd0000000-0000-4000-8000-000000000012',
   'd0000000-0000-4000-8000-000000000021', 'd0000000-0000-4000-8000-000000000003',
   date_trunc('day', now()) + interval '3 days 15 hours',
   date_trunc('day', now()) + interval '3 days 17 hours',
   'waiting', 'Demo waitlist entry (synthetic)');

insert into public.walkin_queue
  (id, guest_name, guest_mobile, service_id, staff_id, status, estimated_wait_minutes, notes)
values
  ('d0000000-0000-4000-8000-000000000051', 'Demo Walk-in Guest', '+910000000099',
   'd0000000-0000-4000-8000-000000000022', 'd0000000-0000-4000-8000-000000000003',
   'waiting', 20, 'Demo walk-in entry (synthetic)');

-- Money ----------------------------------------------------------------------

insert into public.coupons
  (id, code, description, discount_type, discount_value, max_discount_paise,
   min_order_paise, valid_from, valid_until, max_redemptions)
values
  ('d0000000-0000-4000-8000-000000000061', 'DEMO10',
   'Demo coupon - synthetic seed data, not a real offer', 'percent', 10, 5000,
   0, now() - interval '1 day', now() + interval '30 days', 100);

-- Automation -----------------------------------------------------------------
-- Sample templates and rules, all disabled by default.

insert into public.message_templates
  (id, code, name, channel, language, body, variables, is_active)
values
  ('d0000000-0000-4000-8000-000000000071', 'demo_booking_confirmation',
   'Demo template: booking confirmation', 'whatsapp', 'en',
   'Demo message: Hi {{customer_name}}, your demo appointment is confirmed for {{appointment_time}}.',
   '["customer_name", "appointment_time"]'::jsonb, false),
  ('d0000000-0000-4000-8000-000000000072', 'demo_appointment_reminder',
   'Demo template: appointment reminder', 'whatsapp', 'en',
   'Demo message: Hi {{customer_name}}, reminder of your demo appointment on {{appointment_time}}.',
   '["customer_name", "appointment_time"]'::jsonb, false);

insert into public.automation_rules
  (id, code, name, description, trigger_event, channel, template_id,
   timing_offset_minutes, is_enabled)
values
  ('d0000000-0000-4000-8000-000000000081', 'demo_booking_confirmation',
   'Demo A1 confirmation', 'Synthetic demo rule; disabled by default.',
   'appointment.confirmed', 'whatsapp', 'd0000000-0000-4000-8000-000000000071', 0, false),
  ('d0000000-0000-4000-8000-000000000082', 'demo_appointment_reminder_24h',
   'Demo A2 day-before reminder', 'Synthetic demo rule; disabled by default.',
   'appointment.reminder_24h', 'whatsapp', 'd0000000-0000-4000-8000-000000000072', -1440, false);

-- Marker: this database contains synthetic demo data only.
insert into public.settings (key, value, description) values
  ('demo_seed', '{"seeded": true, "source": "supabase/seed.sql"}'::jsonb,
   'Marks a database containing synthetic demo data');

commit;
