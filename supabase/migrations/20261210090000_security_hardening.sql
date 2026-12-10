-- Security hardening from the Phase 1 database review.
-- Applied migrations are never edited; this file only replaces policies,
-- grants, one view and one trigger function.

-- ---------------------------------------------------------------------------
-- 1. Public catalogue reads for both anon and signed-in customers.
-- ---------------------------------------------------------------------------
-- The storefront must work for visitors and for customers who are signed in.
-- Widening the policies to `authenticated` is safe for services, working_hours
-- and holidays: they hold shop-facing data only.

alter policy services_public_read on public.services to anon, authenticated;
alter policy working_hours_public_read on public.working_hours to anon, authenticated;
alter policy holidays_public_read on public.holidays to anon, authenticated;

-- Shop-wide hours were readable by any signed-in user through the staff
-- policy, including inactive rows. Staff keep that access; customers now get
-- only the active rows from the public policy above.
alter policy working_hours_staff_select on public.working_hours
  using (
    private.is_owner()
    or private.is_receptionist()
    or (staff_id is null and private.is_staff())
    or staff_id = private.current_staff_id()
  );

-- staff is different: `authenticated` has a full-table SELECT grant because
-- staff, owner and receptionist policies need contact columns. Widening the
-- policy would expose staff.mobile/email to every customer, so public staff
-- info moves to a view with public columns only. The base table stays private.
create or replace view public.staff_public
with (security_invoker = false) -- runs as the view owner; only public columns are exposed
as
select id, display_name, title, bio, photo_url, is_active, sort_order
from public.staff
where is_active;

grant select on public.staff_public to anon, authenticated;

drop policy staff_public_read on public.staff;

-- The anon path now reads public staff info through the view, like customers.
revoke select (id, display_name, title, bio, photo_url, is_active, sort_order)
  on public.staff from anon;

-- ---------------------------------------------------------------------------
-- 2. Appointment updates: barbers only progress status, customers only cancel.
-- ---------------------------------------------------------------------------
-- Replaces the body of the existing trigger function; the trigger itself is
-- unchanged. RLS limits which rows each role sees, this limits which columns
-- they may change. Server sessions (service_role, jobs, seeds) have no JWT and
-- stay unrestricted.

create or replace function public.guard_appointment_customer_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if private.current_staff_id() is not null then
    -- Owner and receptionist manage appointments (row access is still RLS).
    if private.is_owner() or private.is_receptionist() then
      if new.status = 'cancelled' and old.status <> 'cancelled' and new.cancelled_at is null then
        new.cancelled_at := now();
      end if;
      return new;
    end if;

    -- Barber: own schedule and status only (SPEC section 10). Never money,
    -- customer, staff, time or token fields; status transitions are still
    -- checked by validate_appointment_status.
    if new.customer_id is distinct from old.customer_id
       or new.staff_id is distinct from old.staff_id
       or new.starts_at is distinct from old.starts_at
       or new.blocked_until is distinct from old.blocked_until
       or new.duration_minutes is distinct from old.duration_minutes
       or new.price_paise is distinct from old.price_paise
       or new.source is distinct from old.source
       or new.hold_expires_at is distinct from old.hold_expires_at
       or new.manage_token is distinct from old.manage_token
       or new.notes is distinct from old.notes
       or new.cancelled_at is distinct from old.cancelled_at
       or new.created_at is distinct from old.created_at then
      raise exception 'barbers may only update appointment status and progress';
    end if;

    if new.cancel_reason is distinct from old.cancel_reason and new.status <> 'cancelled' then
      raise exception 'cancel_reason may only be set when cancelling';
    end if;

    if new.status = 'cancelled' and old.status <> 'cancelled' then
      new.cancelled_at := now();
    end if;

    return new;
  end if;

  if private.current_customer_id() is null then
    return new;
  end if;

  -- Customer: may only cancel. notes, manage_token, cancelled_at and every
  -- money/customer/time/progress field are now compared, not just some.
  if new.customer_id is distinct from old.customer_id
     or new.staff_id is distinct from old.staff_id
     or new.starts_at is distinct from old.starts_at
     or new.blocked_until is distinct from old.blocked_until
     or new.duration_minutes is distinct from old.duration_minutes
     or new.price_paise is distinct from old.price_paise
     or new.source is distinct from old.source
     or new.hold_expires_at is distinct from old.hold_expires_at
     or new.manage_token is distinct from old.manage_token
     or new.notes is distinct from old.notes
     or new.checked_in_at is distinct from old.checked_in_at
     or new.started_at is distinct from old.started_at
     or new.completed_at is distinct from old.completed_at
     or new.cancelled_at is distinct from old.cancelled_at then
    raise exception 'customers may only cancel their own appointment';
  end if;

  if new.status is distinct from old.status and new.status <> 'cancelled' then
    raise exception 'customers may only cancel their own appointment';
  end if;

  if new.cancel_reason is distinct from old.cancel_reason and new.status <> 'cancelled' then
    raise exception 'cancel_reason may only be set when cancelling';
  end if;

  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.cancelled_at := now();
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Financial records are never hard-deleted (refund or void instead).
-- ---------------------------------------------------------------------------

revoke delete on public.payments, public.refunds from authenticated;

drop policy payments_receptionist_all on public.payments;
drop policy payments_owner_all on public.payments;

create policy payments_receptionist_select on public.payments
  for select to authenticated
  using (private.is_receptionist());
create policy payments_receptionist_insert on public.payments
  for insert to authenticated
  with check (private.is_receptionist());
create policy payments_receptionist_update on public.payments
  for update to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());

create policy payments_owner_select on public.payments
  for select to authenticated
  using (private.is_owner());
create policy payments_owner_insert on public.payments
  for insert to authenticated
  with check (private.is_owner());
create policy payments_owner_update on public.payments
  for update to authenticated
  using (private.is_owner())
  with check (private.is_owner());

drop policy refunds_receptionist_all on public.refunds;
drop policy refunds_owner_all on public.refunds;

create policy refunds_receptionist_select on public.refunds
  for select to authenticated
  using (private.is_receptionist());
create policy refunds_receptionist_insert on public.refunds
  for insert to authenticated
  with check (private.is_receptionist());
create policy refunds_receptionist_update on public.refunds
  for update to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());

create policy refunds_owner_select on public.refunds
  for select to authenticated
  using (private.is_owner());
create policy refunds_owner_insert on public.refunds
  for insert to authenticated
  with check (private.is_owner());
create policy refunds_owner_update on public.refunds
  for update to authenticated
  using (private.is_owner())
  with check (private.is_owner());

-- Appointments are cancelled, not deleted. Receptionists lose DELETE; only the
-- owner keeps it for correcting data-entry mistakes.
drop policy appointments_receptionist_all on public.appointments;

create policy appointments_receptionist_select on public.appointments
  for select to authenticated
  using (private.is_receptionist());
create policy appointments_receptionist_insert on public.appointments
  for insert to authenticated
  with check (private.is_receptionist());
create policy appointments_receptionist_update on public.appointments
  for update to authenticated
  using (private.is_receptionist())
  with check (private.is_receptionist());
