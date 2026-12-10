-- Public read access to the barber -> service skill mapping.
--
-- The storefront Barbers page needs to know which services each barber
-- performs. Until now staff_services was granted to authenticated only and its
-- policies were staff-only, so anon reads were denied.
--
-- Design (least privilege, base-table policy rather than a new view):
--   * Rows: a permissive SELECT policy exposes a mapping only when the staff
--     member is publicly listed and the service is publicly visible.
--     staff_public is the public definition of an active staff member (the
--     base staff table has no anon grant), and published + active is the same
--     predicate as services_public_read.
--   * Columns: only the mapping key (staff_id, service_id) is granted. The
--     table's other column (created_at) stays private for anon and
--     authenticated alike; re-grant it later if an admin screen needs it.
--   * time_off and every other private table are untouched.
--
-- The existing staff/owner policies on staff_services keep working: the new
-- policy is permissive and adds to them, it does not replace them.

create policy staff_services_public_read on public.staff_services
  for select to anon, authenticated
  using (
    exists (
      select 1
      from public.staff_public public_staff
      where public_staff.id = staff_services.staff_id
    )
    and exists (
      select 1
      from public.services public_service
      where public_service.id = staff_services.service_id
        and public_service.is_published
        and public_service.is_active
    )
  );

-- anon had no grant on this table at all: expose the mapping columns only.
grant select (staff_id, service_id) on public.staff_services to anon;

-- authenticated had a table-wide SELECT from the Phase 1 grants. Narrow it to
-- the mapping key so signed-in customers cannot read created_at through the
-- public policy; staff still reach their rows through the existing policies.
revoke select on public.staff_services from authenticated;
grant select (staff_id, service_id) on public.staff_services to authenticated;
