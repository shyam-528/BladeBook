-- Least-privilege grants. RLS is the row filter; grants decide what is
-- reachable at all. service_role keeps Supabase's default grants and bypasses
-- RLS for server-side jobs and webhooks.

-- anon: public catalogue only, with public staff columns (no contact details).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

grant select (id, display_name, title, bio, photo_url, is_active, sort_order)
  on public.staff to anon;
grant select on public.services to anon;
grant select on public.working_hours to anon;
grant select on public.holidays to anon;

-- authenticated: row access is still filtered by the policies above.
revoke all on all tables in schema public from authenticated;
revoke all on all sequences in schema public from authenticated;

grant select on
  public.customers,
  public.roles,
  public.staff,
  public.consents,
  public.services,
  public.staff_services,
  public.working_hours,
  public.time_off,
  public.holidays,
  public.appointments,
  public.appointment_services,
  public.waitlist,
  public.walkin_queue,
  public.payments,
  public.refunds,
  public.coupons,
  public.loyalty_ledger,
  public.referrals,
  public.commission_rules,
  public.automation_rules,
  public.message_templates,
  public.notification_outbox,
  public.delivery_events,
  public.webhook_events,
  public.products,
  public.stock_movements,
  public.expenses,
  public.feedback,
  public.audit_log,
  public.settings
to authenticated;

grant insert, update, delete on
  public.customers,
  public.roles,
  public.staff,
  public.consents,
  public.services,
  public.staff_services,
  public.working_hours,
  public.time_off,
  public.holidays,
  public.appointments,
  public.appointment_services,
  public.waitlist,
  public.walkin_queue,
  public.payments,
  public.refunds,
  public.coupons,
  public.referrals,
  public.commission_rules,
  public.automation_rules,
  public.message_templates,
  public.products,
  public.stock_movements,
  public.expenses,
  public.settings
to authenticated;

-- Append-only tables: owner may add loyalty entries, never edit them.
grant insert on public.loyalty_ledger to authenticated;

-- Helper functions used by the policies.
grant usage on schema private to authenticated, service_role;

revoke execute on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;
