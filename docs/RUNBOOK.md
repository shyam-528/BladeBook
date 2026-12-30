# BladeBook operations runbook

**Current operating mode is local development.** No production domain, paid hosting, scheduler, provider credentials or customer outreach are authorized by this runbook.

## Start and verify the existing demo

Start Docker Desktop. From the repository root run `pnpm db:start`, then `pnpm exec supabase migration up --local` and `pnpm dev`. Open [Home](http://localhost:3000/), [Book](http://localhost:3000/book) or [Admin](http://localhost:3000/admin). The original local database is already seeded. Never run reset, repeat seed, integration tests or the load harness against it. Keep CLI status output, credentials and local environment files private.

| Probe | Expected behavior | Response to failure |
|---|---|---|
| `GET /api/health` | 200, service and current UTC timestamp | Check process, port and deployment logs. Restart the app if the process is down. |
| `GET /api/ready` | 200 and `ready: true` when settings, published menu and a matching barber are available | A 503 means stop directing new bookings here. Check database connectivity, service settings and staff assignments. |

Readiness is a minimum check. It does not reserve a slot, test a real delivery, verify tomorrow's rota or exercise a payment. Probe it sparingly because it queries the database.

## Customer login test

Use the disposable stack below with migrations and seed data. From apps/web run `node --env-file=.env.local node_modules/vitest/vitest.mjs run lib/server/__integration__/customer-account.test.ts` with HG_LOGIN_TEST=1 and NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321 in that process. This creates two test users, places two appointments and cancels one. It consumes five sign-in attempts. Refresh the disposable stack before rerunning. Never point this suite at the demo.

## Rehearse on a disposable stack

Use an isolated checkout and a separate Supabase project. Never point these commands at the existing demo, a shared test database or production. See [CI](../.github/workflows/ci.yml) for the automated SQL and browser setup.

1. In the disposable checkout only, set the local Supabase project ID to `bladebookp8check`, ports to API 55321, DB 55322 and shadow DB 55320. Disable Studio and local SMTP if another stack is running. Start that project. Confirm the database container name and that there are zero staff members. Configure its local-only test environment through the project's standard loader. Keep provider credentials unset. Use local development fake notifications.
2. Apply migrations from scratch with seeding disabled. Run each SQL file in `supabase/tests` through `psql -Xq -v ON_ERROR_STOP=1` on that container. In a POSIX shell run `docker exec -i supabase_db_bladebookp8check sh -s < scripts/restore-drill.sh`. A clean source and an unused target database name are required. See the scope below.
3. Reset **only that disposable project** without seed. Run the fake-clock integration suite from `apps/web` with `PHASE5_INTEGRATION=1` and `node --env-file=.env.local node_modules/vitest/vitest.mjs run lib/server/__integration__/phase5-fake-clock.test.ts`. Reset the disposable project again before loading its demo fixtures with `pnpm db:seed`.
4. In the test checkout run `pnpm lint`, `pnpm typecheck` and `pnpm test`. Start the development app on loopback port 3200. Verify this server sees only the isolated catalogue. Set `PLAYWRIGHT_BASE_URL` to `http://127.0.0.1:3200` and `NEXT_PUBLIC_SUPABASE_URL` to `http://127.0.0.1:55321` in the test process. Use `pnpm --filter web exec playwright test --workers=1 --timeout=90000 --trace=off`. Tests mutate fixtures and consume local booking limits. Refresh the disposable fixtures between independent runs.
5. For the confirmed booking race set `BASE_URL` to `http://127.0.0.1:3200` with the same isolated database. From the root run `node --env-file=apps/web/.env.local tests/phase3-acceptance/run.mjs --availability-load --confirm-winner`. Expect identical slot lists, one successful hold, 49 conflicts and one confirmed row after the fake code. This leaves a synthetic booking. With only the fake payment provider, run `node --env-file=apps/web/.env.local tests/phase4-acceptance/run.mjs`. This changes payment settings and fixtures.
6. Build against the disposable environment with `pnpm build`. Start on loopback port 3100 in production mode. Set `BASE_URL` accordingly. Repeat the race with `--availability-load --concurrency` instead of `--confirm-winner`. This variant releases the winner. Run mobile Lighthouse against the six routes in [the checklist](LAUNCH.md) with performance, accessibility and SEO categories. Keep reports local.
7. Stop the test processes and remove the disposable project with its temporary volumes. Verify the original demo still responds on port 3000. Never run a blanket Docker cleanup.

## Backup and recovery

The [local drill](../scripts/restore-drill.sh) uses synthetic data. It archives the public and private application schemas, restores them into a new database and checks price, duration, unpublished state, the appointment exclusion constraint and customer row security. Managed auth dependencies are stand-ins. Owners, grants, actual authenticated sessions, files and hosted restore times remain untested.

Before any hosted pilot, agree on maximum data loss and downtime with the owner. Verify backup retention and alerts on the selected plan. Arrange independent object backups for any future gallery. Supabase database backups exclude Storage objects. See [Supabase backup scope and restore procedures](https://supabase.com/docs/guides/platform/backups).

For a hosted rehearsal, record the backup timestamp and start time. Restore to a restricted recovery environment with outbound jobs, webhooks and provider sends disabled. Verify migration history, roles, grants, RLS, staff sign-in, media, appointment counts, overlapping-slot rejection, consent state, payment totals and the pending outbox. Compare provider records before resuming any jobs. Record restore time, data gap, discrepancies and reviewer approval. Destroy the recovery copy under the agreed retention policy. A failed drill blocks launch.

## Alerts and incident response

- Assign an on-call recipient before hosting. Attach a restricted log collector for `bladebook.request_error` events from [instrumentation](../apps/web/instrumentation.ts). The hook emits only area and request type. Configure separate HTTP status monitoring for handled 5xx responses. Scrub URLs, headers, bodies, phone numbers, codes, tokens and payment data from platform logs and traces.
- Proposed initial monitoring checks are liveness every minute, readiness every five minutes and an alert on two consecutive failures. Also alert on missed backups, missing scheduler heartbeat, persistent webhook 413/5xx responses, stalled retries, failed deliveries and reconciliation mismatches. Rehearse delivery and acknowledgement before opening traffic.
- During an incident pause new bookings at the host, preserve inbound payment deliveries where safe and pause affected jobs. Record UTC incident times and minimal non-sensitive references. Ask reception to collect callback requests only. For payment ambiguity, compare provider and database records. Never settle from a redirect or manually replay charges.
- Roll back to the last compatible build if the schema supports it. Otherwise keep writes paused and apply a reviewed forward correction. Use a verified restore for data loss only after owner approval. Reconcile bookings, provider events and pending job keys before resuming traffic. Retry once with the same idempotency key where supported. Confirm health, readiness and a controlled booking before reopening. Record cause and corrective action.
