-- Staff can attest to money received at the shop. No direct staff writes to
-- payments, no gateway status changes, and no access to provider credentials.
alter table public.payments add column collected_by_staff_id uuid references public.staff(id);
create unique index one_desk_receipt_per_visit on public.payments (appointment_id)
  where provider = 'desk';

-- Only the balance and state needed on a staff member's own board. Do not
-- grant barbers table access to the shop's payment history.
create function public.desk_balances(p_ids uuid[])
returns table (appointment_id uuid, status text, balance_paise integer)
language sql stable security definer set search_path = '' as $$
  with actor as (
    select private.current_staff_id() as id, private.current_staff_role() as role
  ), totals as (
    select a.id, greatest(0, a.price_paise - coalesce(sum(p.amount_paise)
        filter (where p.status = 'captured'), 0))::integer as due,
      bool_or(p.status in ('created', 'pending', 'authorized')) as pending,
      bool_or(p.status in ('refunded', 'partially_refunded') or exists (
        select 1 from public.refunds r where r.payment_id = p.id and r.status in ('processed','pending')
      )) as refund,
      bool_or(p.provider = 'desk') as desk,
      bool_or(p.status = 'failed') as failed
    from public.appointments a cross join actor
    left join public.payments p on p.appointment_id = a.id and p.purpose in ('full','deposit','balance')
    where a.id = any(p_ids) and (actor.role in ('owner','receptionist')
      or (actor.role = 'barber' and a.staff_id = actor.id))
    group by a.id
  )
  select id, case when refund then 'refunded' when pending then 'pending'
    when due = 0 then 'paid' when desk then 'review' when failed then 'failed'
    else 'unpaid' end, due from totals
$$;

create function public.record_desk_receipt(
  p_appointment_id uuid, p_method text, p_expected_paise integer
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := private.current_staff_id();
  actor_role text := private.current_staff_role();
  visit public.appointments%rowtype;
  bill record;
  receipt_id uuid;
  received_at timestamptz;
begin
  if actor_id is null or actor_role is null or actor_role not in ('owner','receptionist','barber') then
    return 'forbidden';
  end if;
  if p_method is null or p_method not in ('cash','upi') or p_expected_paise is null or p_expected_paise < 1 then
    return 'invalid';
  end if;

  -- Concurrent desk submissions serialize here. Scope the lock as well as the read.
  select * into visit from public.appointments
    where id = p_appointment_id and (actor_role <> 'barber' or staff_id = actor_id)
    for update;
  if not found then return 'forbidden'; end if;
  if visit.status not in ('confirmed','checked_in','in_service','completed') or
    (visit.starts_at at time zone 'Asia/Kolkata')::date > (now() at time zone 'Asia/Kolkata')::date then
    return 'invalid';
  end if;
  perform 1 from public.payments where appointment_id = visit.id for update;
  select * into bill from public.desk_balances(array[visit.id]);
  if not found then return 'forbidden'; end if;
  if bill.status = 'paid' then return 'already'; end if;
  if bill.status not in ('unpaid','failed') or bill.balance_paise <> p_expected_paise then
    return 'review';
  end if;

  received_at := clock_timestamp();
  insert into public.payments (
    appointment_id, customer_id, provider, amount_paise, status, method, purpose,
    idempotency_key, collected_by_staff_id, created_at, captured_at
  ) values (
    visit.id, visit.customer_id, 'desk', bill.balance_paise, 'captured', p_method::public.payment_method,
    (case when bill.balance_paise < visit.price_paise then 'balance' else 'full' end)::public.payment_purpose,
    'desk:' || visit.id::text, actor_id, received_at, received_at
  ) on conflict do nothing returning id into receipt_id;
  if receipt_id is null then return 'review'; end if;

  insert into public.audit_log (actor_auth_user_id, actor_staff_id, actor_role, action, entity_table, entity_id, after)
    values (auth.uid(), actor_id, actor_role, 'payment.desk_received', 'payments', receipt_id::text,
      jsonb_build_object('appointment_id', visit.id, 'method', p_method, 'amount_paise', bill.balance_paise));
  return 'recorded';
end;
$$;

revoke all on function public.desk_balances(uuid[]) from public, anon;
revoke all on function public.record_desk_receipt(uuid,text,integer) from public, anon;
grant execute on function public.desk_balances(uuid[]) to authenticated;
grant execute on function public.record_desk_receipt(uuid,text,integer) to authenticated;
