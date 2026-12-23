-- Phase 7 T2 database invariants: loyalty, referrals and coupon redemption.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase7_t2_loyalty_referrals_coupons.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- Fixtures -------------------------------------------------------------------
insert into public.customers (id, full_name, mobile) values
  ('c7000000-0000-4000-8000-000000000001', 'T2 Referrer', '+919200000001'),
  ('c7000000-0000-4000-8000-000000000002', 'T2 Friend', '+919200000002'),
  ('c7000000-0000-4000-8000-000000000003', 'T2 Other', '+919200000003');

insert into public.staff (id, role_id, display_name, mobile) values
  ('c7000000-0000-4000-8000-000000000011',
   (select id from public.roles where code = 'barber'), 'T2 Barber', '+919200000011');

insert into public.services (id, slug, name, price_paise, duration_minutes, is_published)
values ('c7000000-0000-4000-8000-000000000021', 't2-haircut', 'Haircut', 20000, 30, true);

insert into public.staff_services (staff_id, service_id)
values ('c7000000-0000-4000-8000-000000000011', 'c7000000-0000-4000-8000-000000000021');

insert into public.coupons (id, code, discount_type, discount_value, max_redemptions)
values ('c7000000-0000-4000-8000-000000000031', 'T2SAVE', 'fixed', 5000, 2);

-- A held appointment to carry the coupon.
insert into public.appointments
  (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise,
   hold_expires_at, manage_token_hash)
values
  ('c7000000-0000-4000-8000-000000000101', 'c7000000-0000-4000-8000-000000000001',
   'c7000000-0000-4000-8000-000000000011', '2031-04-10T05:00:00Z', '2031-04-10T05:35:00Z',
   30, 20000, now() + interval '5 minutes', 't2-hash-101');

-- (a) The coupon snapshot columns exist with their guards.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'coupon_id'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'discount_paise'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'coupon_redeemed_at'
  ) then
    raise exception 'FAIL: the coupon snapshot columns are missing';
  end if;

  begin
    update public.appointments set discount_paise = -1
    where id = 'c7000000-0000-4000-8000-000000000101';
    raise exception 'FAIL: a negative discount was accepted';
  exception when check_violation then
    null;
  end;

  raise notice 'PASS: coupon snapshot columns exist and reject a negative discount';
end;
$$;

-- (b) Applying a coupon stores the server discount once and is idempotent.
do $$
declare
  v_discount integer;
  v_price integer;
  v_code text;
begin
  select discount_paise, coupon_code into v_discount, v_code
  from public.apply_booking_coupon(
    'c7000000-0000-4000-8000-000000000101',
    'c7000000-0000-4000-8000-000000000031',
    'T2SAVE',
    5000
  );

  if v_discount <> 5000 or v_code <> 'T2SAVE' then
    raise exception 'FAIL: the coupon was not stored (%, %)', v_discount, v_code;
  end if;

  select price_paise into v_price
  from public.appointments where id = 'c7000000-0000-4000-8000-000000000101';

  if v_price <> 15000 then
    raise exception 'FAIL: the discounted price is %, expected 15000', v_price;
  end if;

  -- A retry must not discount a second time.
  select discount_paise into v_discount
  from public.apply_booking_coupon(
    'c7000000-0000-4000-8000-000000000101',
    'c7000000-0000-4000-8000-000000000031',
    'T2SAVE',
    5000
  );

  select price_paise into v_price
  from public.appointments where id = 'c7000000-0000-4000-8000-000000000101';

  if v_discount <> 5000 or v_price <> 15000 then
    raise exception 'FAIL: a retry discounted again (discount %, price %)', v_discount, v_price;
  end if;

  raise notice 'PASS: coupon applied once, retry is a no-op';
end;
$$;

-- (c) Redemption is counted exactly once, only for a confirmed booking.
do $$
declare
  v_first integer;
  v_second integer;
  v_count integer;
begin
  -- Still held: nothing to redeem yet.
  if public.redeem_booking_coupon('c7000000-0000-4000-8000-000000000101', now()) <> 0 then
    raise exception 'FAIL: a held appointment redeemed a coupon';
  end if;

  update public.appointments
  set status = 'confirmed', hold_expires_at = null
  where id = 'c7000000-0000-4000-8000-000000000101';

  v_first := public.redeem_booking_coupon('c7000000-0000-4000-8000-000000000101', now());
  v_second := public.redeem_booking_coupon('c7000000-0000-4000-8000-000000000101', now());

  select redemption_count into v_count
  from public.coupons where id = 'c7000000-0000-4000-8000-000000000031';

  if v_first <> 5000 or v_second <> 0 or v_count <> 1 then
    raise exception 'FAIL: redemption was not exactly once (%, %, count %)',
      v_first, v_second, v_count;
  end if;

  raise notice 'PASS: one redemption per appointment';
end;
$$;

-- (d) The loyalty ledger stays append-only and one entry per visit and kind.
insert into public.loyalty_ledger (customer_id, appointment_id, kind, points, reason)
values ('c7000000-0000-4000-8000-000000000001',
        'c7000000-0000-4000-8000-000000000101', 'earn', 1, 'completed_visit');

do $$
begin
  begin
    insert into public.loyalty_ledger (customer_id, appointment_id, kind, points)
    values ('c7000000-0000-4000-8000-000000000001',
            'c7000000-0000-4000-8000-000000000101', 'earn', 1);
    raise exception 'FAIL: a second earn entry for one visit was accepted';
  exception when unique_violation then
    null;
  end;

  begin
    update public.loyalty_ledger set points = 5
    where appointment_id = 'c7000000-0000-4000-8000-000000000101';
    raise exception 'FAIL: the loyalty ledger accepted an update';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    null;
  end;

  begin
    delete from public.loyalty_ledger
    where appointment_id = 'c7000000-0000-4000-8000-000000000101';
    raise exception 'FAIL: the loyalty ledger accepted a delete';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    null;
  end;

  raise notice 'PASS: loyalty ledger is append-only and unique per visit';
end;
$$;

-- (e) Referrals: no self-referral, one referral per friend.
insert into public.referrals (referrer_customer_id, referred_customer_id)
values ('c7000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000002');

do $$
begin
  begin
    insert into public.referrals (referrer_customer_id, referred_customer_id)
    values ('c7000000-0000-4000-8000-000000000003', 'c7000000-0000-4000-8000-000000000002');
    raise exception 'FAIL: a friend was referred twice';
  exception when unique_violation then
    null;
  end;

  begin
    insert into public.referrals (referrer_customer_id, referred_customer_id)
    values ('c7000000-0000-4000-8000-000000000003', 'c7000000-0000-4000-8000-000000000003');
    raise exception 'FAIL: a self-referral was accepted';
  exception when check_violation or unique_violation then
    null;
  end;

  raise notice 'PASS: referrals block self and duplicate';
end;
$$;

-- (f) A20/A21 reference rows are seeded and linked.
do $$
declare
  v_rule public.automation_rules;
  v_code text;
begin
  foreach v_code in array array['a20_loyalty', 'a21_referral'] loop
    select * into v_rule from public.automation_rules where code = v_code;

    if not found or v_rule.template_id is null then
      raise exception 'FAIL: rule % is missing or unlinked', v_code;
    end if;

    if not exists (
      select 1 from public.message_templates t
      where t.id = v_rule.template_id and t.code = v_code and t.language = 'en'
    ) then
      raise exception 'FAIL: rule % points at the wrong template', v_code;
    end if;
  end loop;

  raise notice 'PASS: A20/A21 rules and templates are seeded and linked';
end;
$$;

-- (g) The coupon functions are service-role only.
do $$
begin
  if has_function_privilege('anon', 'public.apply_booking_coupon(uuid, uuid, text, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.redeem_booking_coupon(uuid, timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.list_completed_appointments_missing_loyalty(integer)', 'execute') then
    raise exception 'FAIL: a browser role can execute a coupon function';
  end if;

  if not has_function_privilege('service_role', 'public.redeem_booking_coupon(uuid, timestamptz)', 'execute') then
    raise exception 'FAIL: service_role cannot redeem a coupon';
  end if;

  raise notice 'PASS: coupon functions are service-role only';
end;
$$;

-- (h) The healing sweep finds completed visits without a stamp, and only those.
do $$
declare
  v_id uuid := 'c7000000-0000-4000-8000-000000000102';
  v_listed boolean;
begin
  insert into public.appointments
    (id, customer_id, staff_id, starts_at, blocked_until, duration_minutes, price_paise,
     manage_token_hash)
  values (v_id, 'c7000000-0000-4000-8000-000000000002',
          'c7000000-0000-4000-8000-000000000011', '2031-04-11T05:00:00Z',
          '2031-04-11T05:35:00Z', 30, 20000, 't2-hash-102');

  update public.appointments set status = 'confirmed' where id = v_id;
  update public.appointments set status = 'checked_in' where id = v_id;
  update public.appointments set status = 'in_service' where id = v_id;
  update public.appointments set status = 'completed', completed_at = now() where id = v_id;

  select exists (
    select 1 from public.list_completed_appointments_missing_loyalty(10) l where l.id = v_id
  ) into v_listed;

  if not v_listed then
    raise exception 'FAIL: a completed visit without a stamp was not listed';
  end if;

  insert into public.loyalty_ledger (customer_id, appointment_id, kind, points)
  values ('c7000000-0000-4000-8000-000000000002', v_id, 'earn', 1);

  select exists (
    select 1 from public.list_completed_appointments_missing_loyalty(10) l where l.id = v_id
  ) into v_listed;

  if v_listed then
    raise exception 'FAIL: a stamped visit was listed again';
  end if;

  raise notice 'PASS: the healing sweep lists only unstamped completed visits';
end;
$$;

rollback;
