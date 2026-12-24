-- Staff changes use the same booking transactions as self-service changes.
-- The server resolves actor identity and validates the proposed slot. Under
-- lock also require the original chair and time, so stale forms cannot move
-- or cancel a replacement appointment. Audit and notices commit together.
create function public.change_desk_booking(
  p_actor uuid, p_appointment_id uuid, p_expected_start timestamptz, p_staff_id uuid,
  p_now timestamptz, p_manage_url text, p_time_zone text,
  p_operation text, p_starts_at timestamptz default null,
  p_blocked_until timestamptz default null, p_duration_minutes integer default null,
  p_price_paise integer default null, p_cancel_reason text default null
)
returns text
language plpgsql security invoker set search_path = ''
as $$
declare
  v_role text;
  v_user uuid;
  v_row public.appointments%rowtype;
  v_after jsonb;
begin
  select r.code::text, s.auth_user_id into v_role, v_user
    from public.staff s join public.roles r on r.id = s.role_id
    where s.id = p_actor and s.is_active and r.code in ('owner','receptionist')
    for share of s;
  if not found then
    raise insufficient_privilege using message = 'Desk access required';
  end if;

  select * into v_row from public.appointments where id = p_appointment_id for update;
  if not found or v_row.status <> 'confirmed'
     or v_row.starts_at is distinct from p_expected_start
     or v_row.staff_id is distinct from p_staff_id
     or v_row.starts_at <= p_now then
    return 'stale';
  end if;

  if p_operation = 'reschedule' then
    if p_starts_at = v_row.starts_at or p_starts_at <= p_now then
      return 'stale';
    end if;
    if public.reschedule_booking_with_change_notices(
      p_appointment_id, p_now, p_starts_at, p_blocked_until, p_staff_id,
      p_duration_minutes, p_price_paise, p_manage_url, p_time_zone
    ) is distinct from 'ok' then
      return 'stale';
    end if;
    v_after := jsonb_build_object('startsAt', p_starts_at, 'staffId', p_staff_id);
  elsif p_operation = 'cancel' then
    if not public.cancel_booking_with_change_notices(
      p_appointment_id, p_now, p_cancel_reason, p_manage_url, p_time_zone
    ) then
      return 'stale';
    end if;
    v_after := jsonb_build_object('status', 'cancelled', 'reason', p_cancel_reason);
  else
    raise invalid_parameter_value using message = 'Unknown desk action';
  end if;

  insert into public.audit_log (
    actor_staff_id, actor_auth_user_id, actor_role, action, entity_table, entity_id, before, after
  ) values (
    p_actor, v_user, v_role, 'booking.' || p_operation, 'appointments', p_appointment_id::text,
    jsonb_build_object('status', v_row.status, 'startsAt', v_row.starts_at, 'staffId', v_row.staff_id),
    v_after
  );
  return 'ok';
end;
$$;

revoke all on function public.change_desk_booking(uuid, uuid, timestamptz, uuid, timestamptz, text, text, text, timestamptz, timestamptz, integer, integer, text) from public, anon, authenticated;
grant execute on function public.change_desk_booking(uuid, uuid, timestamptz, uuid, timestamptz, text, text, text, timestamptz, timestamptz, integer, integer, text) to service_role;
