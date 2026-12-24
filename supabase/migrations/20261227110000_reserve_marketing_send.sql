-- Phase 7 review. Serialize only marketing sends for the same customer.
-- The worker also checks policy before rendering. At provider handoff,
-- re-check consent and count both confirmed and outstanding reservations.
create function public.reserve_marketing_send(p_id uuid, p_worker text, p_now timestamptz)
returns text language plpgsql security invoker set search_path = ''
as $$
declare
  v_customer uuid;
  v_local timestamp := p_now at time zone 'Asia/Kolkata';
  v_month timestamp := date_trunc('month', v_local);
begin
  select customer_id into v_customer from public.notification_outbox
    where id = p_id and status = 'processing' and locked_by = p_worker
      and message_kind = 'marketing' and send_started_at is null
    for update;
  if not found or p_now is null then return 'lost'; end if;

  perform 1 from public.consents where customer_id = v_customer
    and type = 'marketing_messages' and granted for update;
  if not found then return 'marketing_consent_missing'; end if;

  if extract(hour from v_local) not between 9 and 20 then return 'quiet_hours'; end if;
  if (select count(*) from public.notification_outbox
      where customer_id = v_customer and message_kind = 'marketing'
        and coalesce(sent_at, send_started_at) >= (v_month at time zone 'Asia/Kolkata')
        and coalesce(sent_at, send_started_at) < ((v_month + interval '1 month') at time zone 'Asia/Kolkata')
     ) >= 2 then
    return 'marketing_cap_reached';
  end if;

  update public.notification_outbox set send_started_at = p_now, locked_at = p_now where id = p_id;
  return 'started';
end;
$$;
revoke all on function public.reserve_marketing_send(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.reserve_marketing_send(uuid,text,timestamptz) to service_role;
