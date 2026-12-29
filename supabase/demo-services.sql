-- Local demo supplement. Apply with pnpm db:seed:services to an existing demo.
-- The seed runner checks the local target and sets the session guard.
begin;

do $$
begin
  if current_setting('app.seed_allowed', true) is distinct from 'local'
     or not exists (select 1 from public.settings where key = 'demo_seed' and value->>'seeded' = 'true')
     or not exists (select 1 from public.staff where id = 'd0000000-0000-4000-8000-000000000003')
  then
    raise exception 'Requires a seeded local demo with Barber A';
  end if;
end $$;

-- Prices in paise. Durations exclude the existing shop-wide cleanup buffer.
-- Preserve later edits and assign only newly created services to the demo barber.
with added as (
  insert into public.services (id, slug, name, price_paise, duration_minutes, is_published, sort_order)
  values
    ('d0000000-0000-4000-8000-000000000101', 'smooth-shave', 'Smooth Shave', 10000, 15, true, 3),
    ('d0000000-0000-4000-8000-000000000102', 'face-mask', 'Face Masking', 15000, 20, true, 4),
    ('d0000000-0000-4000-8000-000000000103', 'head-massage', 'Head Massage', 15000, 20, true, 5),
    ('d0000000-0000-4000-8000-000000000104', 'hair-colour', 'Hair Colouring', 50000, 45, true, 6),
    ('d0000000-0000-4000-8000-000000000105', 'hair-straightening', 'Hair Straightening', 100000, 90, true, 7),
    ('d0000000-0000-4000-8000-000000000106', 'bright-facial', 'Bright Facial', 50000, 45, true, 8),
    ('d0000000-0000-4000-8000-000000000107', 'hair-spa', 'Hair Spa', 40000, 45, true, 9),
    ('d0000000-0000-4000-8000-000000000108', 'de-tan', 'De-tan', 30000, 25, true, 10),
    ('d0000000-0000-4000-8000-000000000109', 'threading', 'Threading', 5000, 10, true, 11),
    ('d0000000-0000-4000-8000-000000000110', 'hair-wash', 'Hair Wash', 10000, 10, true, 12)
  on conflict do nothing
  returning id
)
insert into public.staff_services (staff_id, service_id)
select 'd0000000-0000-4000-8000-000000000003', id from added;

commit;
