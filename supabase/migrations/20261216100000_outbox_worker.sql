-- Phase 5 T1: outbox worker support.
--
-- Adds the send-state marker, provider id and message class used by the
-- at-most-once send design (apps/web/lib/server/outbox-worker.ts), the safe
-- claim function required by docs/SPEC.md §8 ("A worker claims rows safely
-- (FOR UPDATE SKIP LOCKED)"), and optional pg_cron wiring for the protected
-- job endpoint.
--
-- ## At-most-once send design
--
--   pending -> processing          claim: lease (locked_at/locked_by), attempts + 1
--   processing -> processing       send_started_at set, conditional on the worker
--                                  still owning the row, immediately before the
--                                  provider call
--   -> sent                        conditional on the same ownership
--   -> pending (backoff) | failed  after a definitive failure or dead letter
--
-- A worker that crashes after send_started_at is set is never allowed to
-- resend: lease recovery marks the row failed with an unknown outcome instead
-- of returning it to pending. The provider call also receives the row's
-- dedupe_key as its idempotency key, so a real adapter (T2) can reconcile an
-- unknown outcome with the provider instead of guessing.
--
-- Existing rows are transactional messages, so message_kind defaults to
-- 'utility'. Marketing automations (A17-A19, Phase 7) must enqueue with
-- message_kind = 'marketing' to get quiet hours and the monthly cap.

alter table public.notification_outbox
  add column message_kind text not null default 'utility',
  add column send_started_at timestamptz,
  add column provider_message_id text;

alter table public.notification_outbox
  add constraint notification_outbox_message_kind_check
  check (message_kind in ('utility', 'marketing'));

comment on column public.notification_outbox.message_kind is
  'utility (booking and transactional) or marketing; marketing is re-checked against quiet hours and the monthly cap before sending';
comment on column public.notification_outbox.send_started_at is
  'Set right before the provider call; a row with it set is never resent automatically (unknown outcome)';
comment on column public.notification_outbox.provider_message_id is
  'The provider message id of the accepted send';

-- The marketing cap counts sends per customer and shop-local month.
create index notification_outbox_marketing_idx
  on public.notification_outbox (customer_id, sent_at)
  where message_kind = 'marketing';

-- Lease recovery scans processing rows by age.
create index notification_outbox_lease_idx
  on public.notification_outbox (locked_at)
  where status = 'processing';

-- ---------------------------------------------------------------------------
-- Claim
-- ---------------------------------------------------------------------------

-- Claims up to p_limit due rows for one worker. FOR UPDATE SKIP LOCKED makes
-- concurrent workers take disjoint rows instead of blocking or double-sending.
-- The attempt is counted at claim time: a worker crash before sending consumes
-- one attempt, which is deliberate (the attempt budget bounds crash loops too).
-- service_role only: it writes rows across all customers.
create or replace function public.claim_notification_outbox(
  p_worker_id text,
  p_limit integer,
  p_now timestamptz
)
returns setof public.notification_outbox
language sql
security definer
set search_path = ''
as $$
  with candidates as (
    select o.id
    from public.notification_outbox o
    where o.status = 'pending'
      and o.scheduled_at <= p_now
      and o.send_started_at is null
    order by o.scheduled_at, o.created_at, o.id
    for update skip locked
    limit least(greatest(p_limit, 0), 100)
  )
  update public.notification_outbox o
  set status = 'processing',
      locked_at = p_now,
      locked_by = p_worker_id,
      attempts = o.attempts + 1,
      updated_at = p_now
  from candidates c
  where o.id = c.id
  returning o.*;
$$;

comment on function public.claim_notification_outbox(text, integer, timestamptz) is
  'Claims due pending outbox rows for one worker with FOR UPDATE SKIP LOCKED; service_role only';

revoke all on function public.claim_notification_outbox(text, integer, timestamptz) from public;
revoke all on function public.claim_notification_outbox(text, integer, timestamptz) from anon, authenticated;
grant execute on function public.claim_notification_outbox(text, integer, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Optional pg_cron wiring
-- ---------------------------------------------------------------------------

-- docs/SPEC.md §3: "Outbox table in PostgreSQL; pg_cron calls a protected
-- worker endpoint every minute."
--
-- Nothing is scheduled unless it is fully configured, so a fresh local reset
-- (no pg_cron/pg_net/Vault, or no secrets) is never broken by this block:
--   1. Enable pg_cron and pg_net for the project (hosted: Dashboard ->
--      Database -> Extensions; local: they may not be installed).
--   2. Store the endpoint and secret in Vault (never in cron.job, which is
--      readable by the cron owner):
--        select vault.create_secret('https://app.example.com/api/v1/jobs/run',
--                                   'bladebook_worker_url');
--        select vault.create_secret('<JOB_RUNNER_SECRET>',
--                                   'bladebook_worker_secret');
--   3. Re-run this block (or the whole migration file on a new database) to
--      schedule the job. The job name is fixed, so it is unscheduled first.
do $$
declare
  worker_url text;
  worker_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null then
    raise notice 'outbox cron not scheduled: Vault is not installed';
    return;
  end if;

  -- A locked-down Vault must not break a reset: treat no privilege as
  -- "not configured" and stop quietly.
  begin
    select decrypted_secret into worker_url
    from vault.decrypted_secrets
    where name = 'bladebook_worker_url';

    select decrypted_secret into worker_secret
    from vault.decrypted_secrets
    where name = 'bladebook_worker_secret';
  exception when insufficient_privilege then
    raise notice 'outbox cron not scheduled: no privilege to read Vault secrets';
    return;
  end;

  if worker_url is null or worker_secret is null then
    raise notice 'outbox cron not scheduled: set the bladebook_worker_url and bladebook_worker_secret Vault secrets';
    return;
  end if;

  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise notice 'outbox cron not scheduled: enable pg_cron and pg_net first';
    return;
  end if;

  if exists (select 1 from cron.job where jobname = 'bladebook-outbox-worker') then
    perform cron.unschedule('bladebook-outbox-worker');
  end if;

  -- The secrets are read from Vault when the job runs, so rotating a secret
  -- needs no reschedule. A missing secret at run time fails the HTTP call,
  -- which is visible in cron.job_run_details and net._http_response.
  perform cron.schedule(
    'bladebook-outbox-worker',
    '* * * * *',
    $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets
                where name = 'bladebook_worker_url'),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret
                                         from vault.decrypted_secrets
                                         where name = 'bladebook_worker_secret')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 10000
      );
    $job$
  );

  raise notice 'outbox cron scheduled every minute';
end;
$$;
