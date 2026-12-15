-- Phase 3 review fix: one active waitlist entry per customer and service.
--
-- A customer who is already waiting (or has an open offer) for a service must
-- not create a second place in line. The application pre-checks this, and the
-- partial unique index closes the concurrent-join race that a select cannot:
-- two simultaneous joins produce one row and one 409.
--
-- Claimed, expired and cancelled rows are outside the predicate, so the same
-- customer can join again once the previous entry is finished.
--
-- Keying on customer and service already implies that two active entries
-- cannot have overlapping desired windows, so a separate exclusion constraint
-- would add nothing.
--
-- Row-level security is unchanged: waitlist keeps its existing policies, and
-- the index is only reachable through them (or the service role).

create unique index waitlist_active_customer_service_key
  on public.waitlist (customer_id, service_id)
  where status in ('waiting', 'offered');

comment on index public.waitlist_active_customer_service_key is
  'At most one waiting/offered waitlist entry per customer and service; the concurrency guard for POST /api/v1/waitlist.';
