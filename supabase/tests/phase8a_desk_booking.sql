-- Run only on a migrated, disposable local stack. All fixtures roll back.
begin;
do $$
declare
  desk uuid;
  shop_owner uuid;
  barber uuid;
  person uuid;
  service uuid;
  booking uuid;
  old_time timestamptz := '2032-01-05 05:00Z';
  new_time timestamptz := '2032-01-05 06:00Z';
  taken timestamptz := '2032-01-05 07:00Z';
  clock_at timestamptz := '2032-01-03 05:00Z';
  url text := 'http://localhost:3000/my-bookings';
  tz text := 'Asia/Kolkata';
  routine regprocedure := 'public.change_desk_booking(uuid,uuid,timestamptz,uuid,timestamptz,text,text,text,timestamptz,timestamptz,integer,integer,text)'::regprocedure;
begin
  if has_function_privilege('anon',routine,'execute')
     or has_function_privilege('authenticated',routine,'execute')
     or not has_function_privilege('service_role',routine,'execute') then
    raise exception 'FAIL: desk RPC must be server-only';
  end if;
  insert into public.staff(role_id,display_name) select id,'Desk test' from public.roles
    where code='receptionist' returning id into desk;
  insert into public.staff(role_id,display_name) select id,'Owner test' from public.roles
    where code='owner' returning id into shop_owner;
  insert into public.staff(role_id,display_name) select id,'Chair test' from public.roles
    where code='barber' returning id into barber;
  insert into public.customers(full_name,mobile) values ('Desk fixture','+919100000807') returning id into person;
  insert into public.services(slug,name,price_paise,duration_minutes)
    values ('desk-fixture','Test cut',20000,30) returning id into service;
  insert into public.appointments(customer_id,staff_id,starts_at,blocked_until,duration_minutes,price_paise)
    values (person,barber,old_time,old_time + interval '35 minutes',30,20000) returning id into booking;
  insert into public.appointment_services(appointment_id,service_id,service_name,price_paise,duration_minutes)
    values (booking,service,'Test cut',20000,30);
  update public.appointments set status='confirmed' where id=booking;
  insert into public.appointments(customer_id,staff_id,starts_at,blocked_until,duration_minutes,price_paise)
    values (person,barber,taken,taken + interval '35 minutes',30,20000);

  begin
    perform public.change_desk_booking(barber,booking,old_time,barber,clock_at,url,tz,'cancel');
    raise exception 'FAIL: barber should be denied';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.change_desk_booking(desk,booking,old_time,barber,clock_at,url,tz,'reschedule',
      taken,taken + interval '35 minutes',30,20000);
    raise exception 'FAIL: overlap was allowed';
  exception when exclusion_violation then null;
  end;
  if public.change_desk_booking(desk,booking,old_time,barber,clock_at,url,tz,'reschedule',
      new_time,new_time + interval '35 minutes',30,20000) is distinct from 'ok' then
    raise exception 'FAIL: move';
  end if;
  if public.change_desk_booking(shop_owner,booking,old_time,barber,clock_at,url,tz,'cancel') is distinct from 'stale' then
    raise exception 'FAIL: stale form cancelled a moved booking';
  end if;
  if public.change_desk_booking(shop_owner,booking,new_time,barber,clock_at,url,tz,'cancel',
      p_cancel_reason=>'desk_cancelled') is distinct from 'ok' then
    raise exception 'FAIL: cancel';
  end if;
  if public.change_desk_booking(shop_owner,booking,new_time,barber,clock_at,url,tz,'cancel') is distinct from 'stale' then
    raise exception 'FAIL: cancellation repeated';
  end if;
  if not exists (select from public.appointments where id=booking and status='cancelled' and starts_at=new_time)
    or (select count(*) from public.audit_log where entity_id=booking::text and
      ((action='booking.reschedule' and actor_staff_id=desk) or (action='booking.cancel' and actor_staff_id=shop_owner))) <> 2
    or (select count(*) from public.notification_outbox where appointment_id=booking and dedupe_key like 'a4_booking_change:%') <> 2
  then raise exception 'FAIL: status, attribution or change notices';
  end if;
end;
$$;
rollback;
