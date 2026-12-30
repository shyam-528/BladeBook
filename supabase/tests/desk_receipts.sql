\set ON_ERROR_STOP on
begin;
-- Isolated test identities, no sign-in or external provider calls.
insert into auth.users(id) values
 ('ec000000-0000-4000-8000-000000000001'),('ec000000-0000-4000-8000-000000000002'),
 ('ec000000-0000-4000-8000-000000000003'),('ec000000-0000-4000-8000-000000000004');
insert into public.staff(id,auth_user_id,display_name,role_id)
select u.id,u.id,'Receipt fixture',r.id from (values
 ('ec000000-0000-4000-8000-000000000001'::uuid,'owner'),
 ('ec000000-0000-4000-8000-000000000002'::uuid,'barber'),
 ('ec000000-0000-4000-8000-000000000003'::uuid,'barber'),
 ('ec000000-0000-4000-8000-000000000004'::uuid,'receptionist')) u(id,role)
 join public.roles r on r.code::text=u.role;
insert into public.customers(id,full_name,mobile)
values ('ec000000-0000-4000-8000-000000000005','Receipt test','+919000099501');
insert into public.appointments(id,customer_id,staff_id,status,starts_at,blocked_until,duration_minutes,price_paise)
select ('ec000000-0000-4000-8000-00000000001'||i)::uuid,
 'ec000000-0000-4000-8000-000000000005','ec000000-0000-4000-8000-000000000002',
 'held',
 now()-i*interval '1 hour',now()-i*interval '1 hour'+interval '35 min',30,20000
from generate_series(1,5) i;
update public.appointments set status='confirmed' where customer_id='ec000000-0000-4000-8000-000000000005';
update public.appointments set status='cancelled' where id='ec000000-0000-4000-8000-000000000013';
update public.appointments set status='checked_in' where id='ec000000-0000-4000-8000-000000000015';
update public.appointments set status='in_service' where id='ec000000-0000-4000-8000-000000000015';
update public.appointments set status='completed' where id='ec000000-0000-4000-8000-000000000015';
insert into public.payments(appointment_id,status,amount_paise,purpose,idempotency_key)
values ('ec000000-0000-4000-8000-000000000012','captured',5000,'deposit','receipt-test-deposit'),
 ('ec000000-0000-4000-8000-000000000014','authorized',20000,'full','receipt-test-pending');
do $$
begin
  assert not has_function_privilege('anon','public.record_desk_receipt(uuid,text,integer)','execute');
  assert not has_function_privilege('anon','public.desk_balances(uuid[])','execute');
  assert not has_table_privilege('authenticated','public.payments','insert');
  assert not has_table_privilege('authenticated','public.payments','update');
end $$;
set local role authenticated;
do $$
declare
  a uuid := 'ec000000-0000-4000-8000-000000000011';
  b uuid := 'ec000000-0000-4000-8000-000000000012';
begin
  perform set_config('request.jwt.claim.sub','ec000000-0000-4000-8000-000000000003',true);
  assert not exists(select from public.desk_balances(array[a]));
  assert public.record_desk_receipt(a,'cash',20000) = 'forbidden';
  perform set_config('request.jwt.claim.sub','ec000000-0000-4000-8000-000000000002',true);
  assert public.record_desk_receipt(a,'card',20000) = 'invalid';
  assert public.record_desk_receipt(a,'cash',1) = 'review';
  assert public.record_desk_receipt(a,'cash',20000) = 'recorded';
  assert public.record_desk_receipt(a,'upi',20000) = 'already';
  assert (select status from public.desk_balances(array[a])) = 'paid';
  assert not exists(select from public.payments where appointment_id = a);
  perform set_config('request.jwt.claim.sub','ec000000-0000-4000-8000-000000000001',true);
  assert public.record_desk_receipt(b,'upi',20000) = 'review';
  assert public.record_desk_receipt(b,'upi',15000) = 'recorded';
  assert public.record_desk_receipt('ec000000-0000-4000-8000-000000000013','cash',20000) = 'invalid';
  assert public.record_desk_receipt('ec000000-0000-4000-8000-000000000014','upi',20000) = 'review';
  perform set_config('request.jwt.claim.sub','ec000000-0000-4000-8000-000000000004',true);
  assert public.record_desk_receipt('ec000000-0000-4000-8000-000000000015','cash',20000) = 'recorded';
end $$;
reset role;
-- Neither a refunded receipt nor a pending refund can be collected again.
insert into public.refunds(payment_id,amount_paise,idempotency_key)
  select id, 1000, 'receipt-test-refund' from public.payments where idempotency_key='receipt-test-deposit';
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub','ec000000-0000-4000-8000-000000000001',true);
  assert public.record_desk_receipt('ec000000-0000-4000-8000-000000000012','upi',1000) = 'review';
end $$;
reset role;
update public.staff set is_active = false where id = 'ec000000-0000-4000-8000-000000000002';
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub','ec000000-0000-4000-8000-000000000002',true);
  assert public.record_desk_receipt('ec000000-0000-4000-8000-000000000011','cash',20000) = 'forbidden';
end $$;
reset role;
do $$
begin
  assert (select count(*)=3 and sum(amount_paise)=55000 from public.payments where provider='desk'
    and customer_id='ec000000-0000-4000-8000-000000000005');
  assert (select count(*)=3 from public.audit_log l join public.payments p
    on p.id::text=l.entity_id and l.actor_staff_id=p.collected_by_staff_id
    where l.action='payment.desk_received' and p.customer_id='ec000000-0000-4000-8000-000000000005');
  assert (select amount_paise=15000 and purpose='balance' and method='upi'
    from public.payments where idempotency_key='desk:ec000000-0000-4000-8000-000000000012');
end $$;
rollback;
