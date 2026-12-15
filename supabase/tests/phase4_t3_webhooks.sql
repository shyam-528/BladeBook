-- Phase 4 T3 database invariants: webhook de-duplication, outbox idempotency
-- and the A12/A13 reference rows.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase4_t3_webhooks.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- (a) One webhook_events row per provider and event id. This unique key is the
--     de-duplication guard behind POST /api/v1/webhooks/razorpay.
insert into public.webhook_events (provider, event_id, event_type, payload, signature_verified)
values ('razorpay', 'evt_t3_duplicate', 'payment.captured', '{}'::jsonb, true);

do $$
begin
  begin
    insert into public.webhook_events (provider, event_id, event_type, payload, signature_verified)
    values ('razorpay', 'evt_t3_duplicate', 'payment.captured', '{}'::jsonb, true);
    raise exception 'FAIL: a duplicate webhook event was accepted';
  exception when unique_violation then
    raise notice 'PASS: duplicate webhook events are rejected';
  end;
end;
$$;

-- The same provider event id may exist for another provider (it is namespaced).
insert into public.webhook_events (provider, event_id, payload)
values ('whatsapp', 'evt_t3_duplicate', '{}'::jsonb);

\echo 'PASS: webhook event ids are namespaced per provider';

-- (b) One outbox row per message key: a retried webhook cannot enqueue twice.
insert into public.notification_outbox (dedupe_key, channel, recipient)
values ('t3:test:1', 'whatsapp', '+919100000000');

do $$
begin
  begin
    insert into public.notification_outbox (dedupe_key, channel, recipient)
    values ('t3:test:1', 'whatsapp', '+919100000000');
    raise exception 'FAIL: a duplicate outbox dedupe_key was accepted';
  exception when unique_violation then
    raise notice 'PASS: duplicate outbox messages are rejected';
  end;
end;
$$;

-- (c) A12/A13 reference rows exist and each rule points at its template.
do $$
begin
  if not exists (
    select 1
    from public.automation_rules r
    join public.message_templates t on t.id = r.template_id
    where r.code = 'a12_payment_receipt' and t.code = 'a12_payment_receipt'
  ) then
    raise exception 'FAIL: the A12 rule/template reference row is missing';
  end if;

  if not exists (
    select 1
    from public.automation_rules r
    join public.message_templates t on t.id = r.template_id
    where r.code = 'a13_refund' and t.code = 'a13_refund'
  ) then
    raise exception 'FAIL: the A13 rule/template reference row is missing';
  end if;

  raise notice 'PASS: A12 and A13 rules and templates exist and are linked';
end;
$$;

-- (d) Refund idempotency: the same key cannot be stored twice.
insert into public.payments (id, amount_paise, idempotency_key)
values ('a3000000-0000-4000-8000-000000000001', 10000, 't3:payment:1');

insert into public.refunds (payment_id, amount_paise, status, idempotency_key)
values ('a3000000-0000-4000-8000-000000000001', 10000, 'processed', 'refund:t3');

do $$
begin
  begin
    insert into public.refunds (payment_id, amount_paise, status, idempotency_key)
    values ('a3000000-0000-4000-8000-000000000001', 10000, 'processed', 'refund:t3');
    raise exception 'FAIL: a duplicate refund idempotency_key was accepted';
  exception when unique_violation then
    raise notice 'PASS: one refund row per idempotency key';
  end;
end;
$$;

-- (e) Both tables keep row-level security.
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.webhook_events'::regclass) then
    raise exception 'FAIL: webhook_events lost row-level security';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.notification_outbox'::regclass) then
    raise exception 'FAIL: notification_outbox lost row-level security';
  end if;

  raise notice 'PASS: webhook_events and notification_outbox keep row-level security';
end;
$$;

\echo 'ALL PHASE 4 T3 CHECKS PASSED'
rollback;
