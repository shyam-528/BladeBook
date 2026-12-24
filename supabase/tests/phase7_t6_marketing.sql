\set ON_ERROR_STOP on
begin;
insert into public.customers(id,full_name,mobile)
values ('a7600000-0000-4000-8000-000000000001','Marketing test','+919430000001');
insert into public.consents(customer_id,type,granted)
values ('a7600000-0000-4000-8000-000000000001','marketing_messages',true);

set local role service_role;
do $$
declare
  customer uuid := 'a7600000-0000-4000-8000-000000000001';
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  morning timestamptz := '2027-01-01 09:00+05:30';
begin
  insert into public.notification_outbox(id,dedupe_key,customer_id,channel,recipient,message_kind,status,locked_by,locked_at)
    select id,id::text,customer,'whatsapp','+919430000001','marketing','processing','test',morning
    from unnest(array[a,b,c]) id;
  if public.reserve_marketing_send(a,'other',morning) <> 'lost' then raise exception 'lease ignored'; end if;
  if public.reserve_marketing_send(a,'test',morning - interval '1 minute') <> 'quiet_hours'
    or public.reserve_marketing_send(a,'test',morning + interval '12 hours') <> 'quiet_hours' then
    raise exception 'quiet hours ignored';
  end if;
  if public.reserve_marketing_send(a,'test',morning) <> 'started' then raise exception 'first blocked'; end if;
  if public.reserve_marketing_send(a,'test',morning) <> 'lost' then raise exception 'duplicate send'; end if;
  update public.notification_outbox set status='sent',sent_at=morning,locked_by=null,locked_at=null where id=a;
  if public.reserve_marketing_send(b,'test',morning) <> 'started' then raise exception 'second blocked'; end if;
  if public.reserve_marketing_send(c,'test',morning) <> 'marketing_cap_reached' then raise exception 'in-flight reservation ignored'; end if;
  update public.consents set granted=false, revoked_at=morning where customer_id=customer;
  if public.reserve_marketing_send(c,'test',morning + interval '1 month') <> 'marketing_consent_missing' then raise exception 'STOP ignored'; end if;
  update public.consents set granted=true, revoked_at=null where customer_id=customer;
  if public.reserve_marketing_send(c,'test',morning + interval '1 month') <> 'started' then raise exception 'new month blocked'; end if;
end;
$$;
rollback;
