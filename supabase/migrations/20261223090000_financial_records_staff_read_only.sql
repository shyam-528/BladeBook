-- Staff sessions may read payments and refunds, never write them.
--
-- docs/SPEC.md section 2 rule 6: a payment is confirmed only by a
-- signature-verified webhook. The app already keeps every payment/refund write
-- on the service role (apps/web/lib/data/payments.ts), but until now the table
-- grants and the insert/update policies still allowed an owner or receptionist
-- session to change status or amounts directly through the Supabase API. This
-- migration makes the rule a database guarantee instead of an app convention:
-- authenticated staff keep SELECT (the existing owner/receptionist policies),
-- service_role keeps its default grants for the webhook and jobs, and no
-- staff role can insert, update or delete.
--
-- expenses is deliberately untouched: the owner still inserts expenses from
-- the Money screen through their own session.

revoke insert, update, delete on public.payments, public.refunds from authenticated;

drop policy payments_receptionist_insert on public.payments;
drop policy payments_receptionist_update on public.payments;
drop policy payments_owner_insert on public.payments;
drop policy payments_owner_update on public.payments;

drop policy refunds_receptionist_insert on public.refunds;
drop policy refunds_receptionist_update on public.refunds;
drop policy refunds_owner_insert on public.refunds;
drop policy refunds_owner_update on public.refunds;
