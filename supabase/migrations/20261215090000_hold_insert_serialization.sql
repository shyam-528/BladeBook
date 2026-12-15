-- Order concurrent appointment inserts per barber and start instant.
--
-- Two simultaneous INSERTs whose ranges overlap both enter the GiST index of
-- no_double_booking and can wait on each other's uncommitted index entries.
-- Under a burst (50 holds for one slot) PostgreSQL resolves that cycle as a
-- deadlock (40P01), which used to surface as a 500. A transaction-scoped
-- advisory lock taken in a BEFORE INSERT trigger makes same-slot writers queue
-- in a fixed order before they touch the index, so every loser after the
-- winner sees a clean exclusion violation (23P01) instead.
--
-- The advisory lock only orders writers: no_double_booking remains the
-- guarantee (docs/SPEC.md section 5) and is not touched here. Overlapping
-- ranges with different start instants still race on the constraint, which
-- the API treats as SLOT_TAKEN or retries.
--
-- No table or policy changes: the trigger function runs as the inserting role,
-- pg_advisory_xact_lock needs no table privileges, and row-level security on
-- appointments is unchanged.

create or replace function public.serialize_appointment_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- One lock per (barber, exact start). extract(epoch) keeps the key stable
  -- whatever time zone the session displays timestamps in.
  perform pg_advisory_xact_lock(
    hashtextextended(
      new.staff_id::text || ':' || (extract(epoch from new.starts_at))::bigint::text,
      0
    )
  );
  return new;
end;
$$;

create trigger appointments_serialize_insert
before insert on public.appointments
for each row execute function public.serialize_appointment_insert();
