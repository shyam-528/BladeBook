-- Row-level security for every table.
-- Roles: anon (public catalogue only), authenticated (customers and staff,
-- separated by private.* helpers), service_role (bypasses RLS for jobs).

alter table public.customers enable row level security;
alter table public.roles enable row level security;
alter table public.staff enable row level security;
alter table public.consents enable row level security;
alter table public.services enable row level security;
alter table public.staff_services enable row level security;
alter table public.working_hours enable row level security;
alter table public.time_off enable row level security;
alter table public.holidays enable row level security;
alter table public.appointments enable row level security;
alter table public.appointment_services enable row level security;
alter table public.waitlist enable row level security;
alter table public.walkin_queue enable row level security;
alter table public.payments enable row level security;
alter table public.refunds enable row level security;
alter table public.coupons enable row level security;
alter table public.loyalty_ledger enable row level security;
alter table public.referrals enable row level security;
alter table public.commission_rules enable row level security;
alter table public.automation_rules enable row level security;
alter table public.message_templates enable row level security;
alter table public.notification_outbox enable row level security;
alter table public.delivery_events enable row level security;
alter table public.webhook_events enable row level security;
alter table public.products enable row level security;
alter table public.stock_movements enable row level security;
alter table public.expenses enable row level security;
alter table public.feedback enable row level security;
alter table public.audit_log enable row level security;
alter table public.settings enable row level security;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------

-- roles: reference data, readable by staff, writable by the owner.
create policy roles_staff_select on public.roles
  for select to authenticated
  using (private.is_staff());

create policy roles_owner_all on public.roles
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- customers: own row, owner everything, receptionist front desk, barber only
-- customers of their own appointments.
create policy customers_select_own on public.customers
  for select to authenticated
  using (auth_user_id = (select auth.uid()));

create policy customers_update_own on public.customers
  for update to authenticated
  using (auth_user_id = (select auth.uid()))
  with check (auth_user_id = (select auth.uid()));

create policy customers_barber_select on public.customers
  for select to authenticated
  using (
    exists (
      select 1 from public.appointments a
      where a.customer_id = customers.id
        and a.staff_id = private.current_staff_id()
    )
  );

create policy customers_receptionist_select on public.customers
  for select to authenticated
  using (private.is_receptionist());

create policy customers_owner_all on public.customers
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- staff: public info for active barbers, self, front desk and owner.
create policy staff_public_read on public.staff
  for select to anon
  using (is_active);

create policy staff_select_self on public.staff
  for select to authenticated
  using (auth_user_id = (select auth.uid()));

create policy staff_receptionist_select on public.staff
  for select to authenticated
  using (private.is_receptionist());

create policy staff_owner_all on public.staff
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- consents: customers manage their own; front desk can read; owner all.
create policy consents_customer_select on public.consents
  for select to authenticated
  using (customer_id = private.current_customer_id());

create policy consents_customer_insert on public.consents
  for insert to authenticated
  with check (customer_id = private.current_customer_id());

create policy consents_customer_update on public.consents
  for update to authenticated
  using (customer_id = private.current_customer_id())
  with check (customer_id = private.current_customer_id());

create policy consents_receptionist_select on public.consents
  for select to authenticated
  using (private.is_receptionist());

create policy consents_owner_all on public.consents
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- ---------------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------------

create policy services_public_read on public.services
  for select to anon
  using (is_published and is_active);

create policy services_staff_select on public.services
  for select to authenticated
  using (private.is_staff());

create policy services_owner_all on public.services
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy staff_services_staff_select on public.staff_services
  for select to authenticated
  using (
    private.is_owner()
    or private.is_receptionist()
    or staff_id = private.current_staff_id()
  );

create policy staff_services_owner_all on public.staff_services
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy working_hours_public_read on public.working_hours
  for select to anon
  using (is_active);

create policy working_hours_staff_select on public.working_hours
  for select to authenticated
  using (
    private.is_owner()
    or private.is_receptionist()
    or staff_id is null
    or staff_id = private.current_staff_id()
  );

create policy working_hours_owner_all on public.working_hours
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy time_off_staff_select on public.time_off
  for select to authenticated
  using (
    private.is_owner()
    or private.is_receptionist()
    or staff_id = private.current_staff_id()
  );

create policy time_off_owner_all on public.time_off
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy holidays_public_read on public.holidays
  for select to anon
  using (true);

create policy holidays_staff_select on public.holidays
  for select to authenticated
  using (private.is_staff());

create policy holidays_owner_all on public.holidays
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- ---------------------------------------------------------------------------
-- Booking
-- ---------------------------------------------------------------------------

create policy appointments_customer_select on public.appointments
  for select to authenticated
  using (customer_id = private.current_customer_id());

create policy appointments_customer_update on public.appointments
  for update to authenticated
  using (customer_id = private.current_customer_id())
  with check (customer_id = private.current_customer_id());

create policy appointments_barber_select on public.appointments
  for select to authenticated
  using (staff_id = private.current_staff_id());

create policy appointments_barber_update on public.appointments
  for update to authenticated
  using (staff_id = private.current_staff_id())
  with check (staff_id = private.current_staff_id());

create policy appointments_receptionist_all on public.appointments
  for all to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());

create policy appointments_owner_all on public.appointments
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy appointment_services_customer_select on public.appointment_services
  for select to authenticated
  using (
    exists (
      select 1 from public.appointments a
      where a.id = appointment_services.appointment_id
        and a.customer_id = private.current_customer_id()
    )
  );

create policy appointment_services_barber_select on public.appointment_services
  for select to authenticated
  using (
    exists (
      select 1 from public.appointments a
      where a.id = appointment_services.appointment_id
        and a.staff_id = private.current_staff_id()
    )
  );

create policy appointment_services_receptionist_all on public.appointment_services
  for all to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());

create policy appointment_services_owner_all on public.appointment_services
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy waitlist_customer_select on public.waitlist
  for select to authenticated
  using (customer_id = private.current_customer_id());

create policy waitlist_receptionist_all on public.waitlist
  for all to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());

create policy waitlist_owner_all on public.waitlist
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy walkin_queue_barber_select on public.walkin_queue
  for select to authenticated
  using (staff_id = private.current_staff_id());

create policy walkin_queue_receptionist_all on public.walkin_queue
  for all to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());

create policy walkin_queue_owner_all on public.walkin_queue
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- ---------------------------------------------------------------------------
-- Money
-- ---------------------------------------------------------------------------

create policy payments_receptionist_all on public.payments
  for all to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());

create policy payments_owner_all on public.payments
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy refunds_receptionist_all on public.refunds
  for all to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());

create policy refunds_owner_all on public.refunds
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy coupons_receptionist_select on public.coupons
  for select to authenticated
  using (private.is_receptionist());

create policy coupons_owner_all on public.coupons
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- loyalty_ledger: append-only, no update/delete policies at all.
create policy loyalty_ledger_customer_select on public.loyalty_ledger
  for select to authenticated
  using (customer_id = private.current_customer_id());

create policy loyalty_ledger_owner_select on public.loyalty_ledger
  for select to authenticated
  using (private.is_owner());

create policy loyalty_ledger_owner_insert on public.loyalty_ledger
  for insert to authenticated
  with check (private.is_owner());

create policy referrals_customer_select on public.referrals
  for select to authenticated
  using (
    referrer_customer_id = private.current_customer_id()
    or referred_customer_id = private.current_customer_id()
  );

create policy referrals_owner_all on public.referrals
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy commission_rules_barber_select on public.commission_rules
  for select to authenticated
  using (staff_id = private.current_staff_id());

create policy commission_rules_owner_all on public.commission_rules
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- ---------------------------------------------------------------------------
-- Automation
-- ---------------------------------------------------------------------------

create policy automation_rules_owner_all on public.automation_rules
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy message_templates_owner_all on public.message_templates
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy notification_outbox_owner_select on public.notification_outbox
  for select to authenticated
  using (private.is_owner());

create policy delivery_events_owner_select on public.delivery_events
  for select to authenticated
  using (private.is_owner());

create policy webhook_events_owner_select on public.webhook_events
  for select to authenticated
  using (private.is_owner());

-- ---------------------------------------------------------------------------
-- Operations
-- ---------------------------------------------------------------------------

create policy products_receptionist_select on public.products
  for select to authenticated
  using (private.is_receptionist());

create policy products_owner_all on public.products
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy stock_movements_owner_all on public.stock_movements
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy expenses_owner_all on public.expenses
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());

create policy feedback_customer_select on public.feedback
  for select to authenticated
  using (customer_id = private.current_customer_id());

create policy feedback_owner_select on public.feedback
  for select to authenticated
  using (private.is_owner());

-- audit_log: owner reads; writes come from service_role. No update/delete.
create policy audit_log_owner_select on public.audit_log
  for select to authenticated
  using (private.is_owner());

create policy settings_staff_select on public.settings
  for select to authenticated
  using (private.is_staff());

create policy settings_owner_all on public.settings
  for all to authenticated
  using (private.is_owner())
  with check (private.is_owner());
