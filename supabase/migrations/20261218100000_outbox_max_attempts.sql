-- Phase 5 T7: align the outbox attempt budget with docs/SPEC.md §8
-- ("Retry 3 times"): one initial send plus three retries.
--
-- `max_attempts` is the total attempt budget (the worker retries while
-- attempts < max_attempts), so the default moves from 3 (one send + two
-- retries) to 4 (one send + three retries).
--
-- Existing rows: no application code path sets `max_attempts` explicitly -
-- every enqueue inserts without the column and takes the default - so a
-- `3` on an in-flight row is the old default, not a per-message choice.
-- Pending/processing rows are therefore raised to 4. Terminal rows
-- (sent/failed/skipped/cancelled) keep the budget they were actually
-- sent under, as history. Rows carrying any other explicit value are
-- untouched.

alter table public.notification_outbox
  alter column max_attempts set default 4;

comment on column public.notification_outbox.max_attempts is
  'Total attempt budget including the first send; default 4 = one send plus three retries (SPEC §8)';

update public.notification_outbox
set max_attempts = 4
where max_attempts = 3
  and status in ('pending', 'processing');
