\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('a7500000-0000-4000-8000-000000000001'), ('a7500000-0000-4000-8000-000000000002');
insert into public.staff(auth_user_id, display_name, role_id)
select 'a7500000-0000-4000-8000-000000000001', 'Test owner', id from public.roles where code='owner';
insert into public.staff(auth_user_id, display_name, role_id)
select 'a7500000-0000-4000-8000-000000000002', 'Test desk', id from public.roles where code='receptionist';
insert into public.products(id, name, sku, reorder_level)
values ('a7500000-0000-4000-8000-000000000003','Test','T5',3);
insert into public.product_reorder_alerts(product_id,stock_quantity,reorder_level)
values ('a7500000-0000-4000-8000-000000000003',0,3);

set local role authenticated;
set local request.jwt.claim.sub = 'a7500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"a7500000-0000-4000-8000-000000000002"}';
do $$
begin
  if exists (select 1 from public.product_reorder_alerts) then raise exception 'desk read alerts'; end if;
  begin
    perform public.apply_stock_movement('a7500000-0000-4000-8000-000000000003',gen_random_uuid(),3,'purchase');
    raise exception 'desk changed stock';
  exception when insufficient_privilege then null;
  end;
end;
$$;

set local request.jwt.claim.sub = 'a7500000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"a7500000-0000-4000-8000-000000000001"}';
do $$
declare
  product uuid := 'a7500000-0000-4000-8000-000000000003';
  movement uuid := gen_random_uuid();
begin
  if not exists (select 1 from public.product_reorder_alerts where product_id=product) then
    raise exception 'owner cannot read alerts';
  end if;
  insert into public.products(name,sku,price_paise,reorder_level,is_active,description)
    values ('Test 2','T5b',1234,0,true,null);
  update public.products set price_paise=500 where id=product;
  begin
    update public.products set stock_quantity=50 where id=product;
    raise exception 'balance changed directly';
  exception when insufficient_privilege then null;
  end;
  perform public.apply_stock_movement(product,movement,3,'purchase','test note');
  perform public.apply_stock_movement(product,movement,3,'purchase','test note');
  begin
    perform public.apply_stock_movement(product,movement,2,'purchase');
    raise exception 'replay with changed quantity accepted';
  exception when unique_violation then null;
  end;
  begin
    perform public.apply_stock_movement(product,gen_random_uuid(),-4,'sale');
    raise exception 'negative stock';
  exception when check_violation then null;
  end;
  begin
    perform public.apply_stock_movement(product,gen_random_uuid(),1,'damage');
    raise exception 'damage added units';
  exception when check_violation then null;
  end;
  if (select stock_quantity from public.products where id=product) <> 3
    or (select count(*) from public.stock_movements where product_id=product) <> 1
    or exists (select 1 from public.product_reorder_alerts where product_id=product and resolved_at is null)
    or (select count(*) from public.audit_log where entity_id=movement::text
      and actor_staff_id=private.current_staff_id() and after::text not like '%test note%') <> 1 then
    raise exception 'balance, history, alert or audit mismatch';
  end if;
  update public.products set is_active=false where id=product;
  begin
    perform public.apply_stock_movement(product,gen_random_uuid(),1,'return');
    raise exception 'inactive product changed';
  exception when check_violation then null;
  end;
end;
$$;
rollback;
