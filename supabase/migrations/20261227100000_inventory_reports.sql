-- Phase 7 T5: owner inventory management and report data.
--
-- 1. The reorder list (`product_reorder_alerts`) becomes readable by the
--    signed-in owner only. Writes stay service-role only (A24 owns them), and
--    anon/receptionist/barber still have no access.
-- 2. `apply_stock_movement` inserts the stock movement row and updates the
--    product stock in one transaction. The guarded UPDATE makes stock go below
--    zero impossible even under concurrent movements, and the function refuses
--    anyone except the owner (staff session) or a service-role server job.

-- ---------------------------------------------------------------------------
-- 1. Owner read on the A24 reorder list
-- ---------------------------------------------------------------------------

grant select on table public.product_reorder_alerts to authenticated;

revoke insert, update, delete on table public.product_reorder_alerts from anon, authenticated;

create policy product_reorder_alerts_owner_select on public.product_reorder_alerts
  for select to authenticated
  using (private.is_owner());

comment on table public.product_reorder_alerts is
  'A24: the reorder list. One open alert per product until restocked; owner-readable, service_role writes only.';

-- ---------------------------------------------------------------------------
-- 2. Atomic stock movement
-- ---------------------------------------------------------------------------

-- Catalogue writes cannot bypass the movement ledger.
revoke insert, update, delete on public.products, public.stock_movements from authenticated;
grant insert (sku, name, description, price_paise, reorder_level, is_active),
      update (sku, name, description, price_paise, reorder_level, is_active)
  on public.products to authenticated;

create or replace function public.apply_stock_movement(
  p_product_id uuid,
  p_movement_id uuid,
  p_delta integer,
  p_reason public.stock_movement_reason,
  p_note text default null
)
returns table (
  movement_id uuid,
  product_id uuid,
  stock_quantity integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_movement_id uuid;
  v_stock integer;
  v_note text;
begin
  -- Staff sessions are `authenticated` with a JWT sub, so private.is_owner()
  -- resolves the caller's role. Server jobs connect with no JWT and run as
  -- service_role. Everyone else is refused before any row is touched.
  if not (private.is_owner() or current_setting('role') = 'service_role') then
    raise exception 'only the owner can change stock' using errcode = '42501';
  end if;

  if p_product_id is null or p_reason is null or p_delta is null then
    raise exception 'product, reason and delta are required' using errcode = '23502';
  end if;

  v_note := nullif(btrim(p_note), '');
  if p_delta = 0 or p_delta not between -1000000 and 1000000 or length(v_note) > 500 then
    raise exception 'invalid stock movement' using errcode = '23514';
  end if;

  if (p_reason in ('purchase', 'return') and p_delta <= 0)
    or (p_reason in ('sale', 'damage') and p_delta >= 0) then
    raise exception 'stock movement delta sign does not match the reason'
      using errcode = '23514';
  end if;

  select p.stock_quantity into v_stock from public.products p
    where p.id = p_product_id for update;
  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  insert into public.stock_movements (id, product_id, delta, reason, note, staff_id)
  values (p_movement_id, p_product_id, p_delta, p_reason, v_note, private.current_staff_id())
  on conflict (id) do nothing returning id into v_movement_id;
  if not found then
    if exists (select 1 from public.stock_movements m where m.id = p_movement_id
        and m.product_id = p_product_id and m.delta = p_delta and m.reason = p_reason
        and m.note is not distinct from v_note and m.staff_id is not distinct from private.current_staff_id()) then
      return query select p_movement_id, p_product_id, v_stock;
      return;
    end if;
    raise exception 'movement id already used' using errcode = '23505';
  end if;

  -- Single guarded UPDATE: the row lock plus the re-checked predicate keeps
  -- stock at or above zero even when two movements race.
  update public.products p
  set stock_quantity = p.stock_quantity + p_delta
  where p.id = p_product_id and p.is_active
    and p.stock_quantity::bigint + p_delta between 0 and 1000000000
  returning p.stock_quantity into v_stock;

  if not found then
    raise exception 'inactive product or invalid balance' using errcode = '23514';
  end if;

  insert into public.audit_log(actor_staff_id, actor_role, action, entity_table, entity_id, after)
  values (private.current_staff_id(), coalesce(private.current_staff_role(), 'service_role'),
    'inventory.movement', 'stock_movements', p_movement_id::text,
    jsonb_build_object('product_id', p_product_id, 'delta', p_delta, 'reason', p_reason));

  return query select v_movement_id, p_product_id, v_stock;
end;
$$;

comment on function public.apply_stock_movement(uuid, uuid, integer, public.stock_movement_reason, text) is
  'Applies one stock movement atomically (movement row + product stock update); owner or service_role only.';

revoke all on function public.apply_stock_movement(uuid, uuid, integer, public.stock_movement_reason, text)
  from public, anon, authenticated;
grant execute on function public.apply_stock_movement(uuid, uuid, integer, public.stock_movement_reason, text)
  to authenticated, service_role;

-- Resolve restocks even while A24 is off. Audit catalogue edits without free text.
create function private.inventory_product_changed()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (not new.is_active or new.stock_quantity >= new.reorder_level) then
    update public.product_reorder_alerts
      set resolved_at = now(), resolved_reason = case when new.is_active then 'restocked' else 'inactive' end
      where product_id = new.id and resolved_at is null;
  end if;
  if tg_op = 'INSERT' or new.stock_quantity = old.stock_quantity then
    insert into public.audit_log(actor_staff_id, actor_role, action, entity_table, entity_id, after)
    values (private.current_staff_id(), private.current_staff_role(),
      case when tg_op = 'INSERT' then 'inventory.created' else 'inventory.updated' end,
      'products', new.id::text, jsonb_build_object('price_paise', new.price_paise,
        'is_active', new.is_active, 'reorder_level', new.reorder_level));
  end if;
  return new;
end;
$$;
revoke all on function private.inventory_product_changed() from public, anon, authenticated;
create trigger inventory_product_changed after insert or update on public.products
  for each row execute function private.inventory_product_changed();
