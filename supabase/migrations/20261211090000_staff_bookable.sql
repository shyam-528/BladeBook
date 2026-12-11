-- Only real barbers are bookable and publicly listed.
--
-- The public Barbers directory reads staff_public, which until now listed every
-- active staff row, owner and receptionist included. An explicit is_bookable
-- flag separates "works here" from "takes appointments", because a role filter
-- would be wrong: an owner may also cut hair.
--
-- Existing rows default to bookable; the seed marks the demo owner and
-- receptionist as not bookable. The base staff table stays private, so the flag
-- is only visible to anon through the view's filter.

alter table public.staff
  add column is_bookable boolean not null default true;

comment on column public.staff.is_bookable is
  'Whether this staff member can be booked and is listed in the public Barbers directory.';

-- No new index: staff holds a handful of rows and the existing
-- staff_active_idx (is_active, sort_order) already serves the view predicate.

-- Same columns and grants as before; the public directory now lists only
-- active staff who actually take appointments. Keeping the view definer-owned
-- (security_invoker = false) preserves the column-level privacy of staff.
create or replace view public.staff_public
with (security_invoker = false) -- runs as the view owner; only public columns are exposed
as
select id, display_name, title, bio, photo_url, is_active, sort_order
from public.staff
where is_active and is_bookable;

grant select on public.staff_public to anon, authenticated;
