# BladeBook

BladeBook is the storefront, booking engine and automation engine for
**HoneyGlow**, a barber shop in Walajapet, Ranipet. The product specification
lives in [`docs/SPEC.md`](docs/SPEC.md); working rules are in
[`AGENTS.md`](AGENTS.md).

This repository is a pnpm workspace:

```
apps/web/          Next.js (App Router) app: storefront, API routes, admin
supabase/          local Supabase config, SQL migrations and database tests
docs/              specification, phases, progress and shop facts
```

## Prerequisites

- **Node.js 22 or newer** (`node --version`)
- **pnpm 12.26.0** (the version pinned in `package.json`):
  - Corepack: `corepack enable` then `corepack prepare pnpm@12.26.0 --activate`
  - or: `npm install -g pnpm@12.26.0`

## Install

```powershell
pnpm install
```

## Develop

```powershell
pnpm dev
```

Open <http://localhost:3000>. The health endpoint is at
<http://localhost:3000/api/health> and returns:

```json
{ "status": "ok", "service": "bladebook-web", "timestamp": "2026-01-01T00:00:00.000Z" }
```

## Quality checks

Run from the repository root:

| Command | What it does |
| --- | --- |
| `pnpm lint` | ESLint (flat config) for `apps/web` |
| `pnpm typecheck` | `next typegen` then `tsc --noEmit` (strict) |
| `pnpm test` | Vitest unit tests (jsdom + Testing Library) |
| `pnpm test:e2e` | Playwright smoke tests |
| `pnpm build` | Production build of `apps/web` |
| `pnpm format` / `pnpm format:check` | Prettier write / check |

The first time you run the end-to-end tests, install the Playwright browser:

```powershell
pnpm --filter web exec playwright install chromium
```

`pnpm test:e2e` starts the Next.js dev server automatically (unless
`PLAYWRIGHT_BASE_URL` points at a running deployment).

## Local database

The database is Supabase (PostgreSQL). Docker Desktop must be running. The
Supabase CLI is a root devDependency, so the commands below work without a
global install:

| Command | What it does |
| --- | --- |
| `pnpm db:start` | Start the local Supabase stack (database, Auth, REST, Studio) |
| `pnpm db:reset` | Recreate the database and apply every migration from scratch |
| `pnpm db:seed` | Load the synthetic demo data into the local database (refuses in production) |
| `pnpm db:status` | Show local URLs and keys |
| `pnpm db:stop` | Stop the local stack |

Local endpoints after `pnpm db:start`: API <http://127.0.0.1:54321>, database
`127.0.0.1:54322` (user `postgres`, password `postgres`), Studio
<http://127.0.0.1:54323>.

Migrations live in `supabase/migrations/` (18 so far) and are applied in
filename order. `supabase/config.toml` holds the local project configuration.

### Demo seed data

`supabase/seed.sql` fills a local database with obviously synthetic data:
Demo owner/receptionist/barber staff, `Test Customer N` customers, HoneyGlow's
real two-service menu (Haircut ₹200 / 30 min, Beard trim ₹120 / 20 min), shop
hours with the Tuesday weekly off, sample appointments in different statuses,
a waitlist entry, a walk-in, a demo coupon and disabled automation rule and
message-template samples. No reviews, ratings or statistics are seeded.

Every row is identifiable as demo: names start with `Demo`/`Test`, emails use
the reserved `example.test` domain, phones are zero placeholders, and a
`demo_seed` row in `settings` marks the database.

```powershell
pnpm db:reset
pnpm db:seed
```

The seed is local-only by design:

- `[db.seed]` stays disabled in `supabase/config.toml`, so `supabase db reset`
  never runs the file implicitly.
- The runner (`scripts/seed.mjs`) refuses to run when `NODE_ENV=production` or
  when `SEED_DATABASE_URL` (optional; defaults to the local Supabase URL) does
  not point at `localhost`/`127.0.0.1`.
- `supabase/seed.sql` itself refuses to run unless the runner has set
  `app.seed_allowed = 'local'` in the same psql session, so running the SQL
  directly against a hosted database writes nothing.

The guard is unit-tested in `apps/web/lib/domain/seed-guard.test.ts` as part of
`pnpm test`.

To verify the constraints and row-level security against a running database
(run them on a freshly reset database, before seeding, because they count exact
rows):

```powershell
Get-Content -Raw supabase/tests/rls_and_constraints.sql |
  docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
Get-Content -Raw supabase/tests/phase1_acceptance_verify.sql |
  docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
Get-Content -Raw supabase/tests/phase3_t4_invariants.sql |
  docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
Get-Content -Raw supabase/tests/phase3_t5_queue.sql |
  docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

All four suites run in one transaction and roll back.
`rls_and_constraints.sql` checks the schema guarantees and role separation;
`phase1_acceptance_verify.sql` is an independent Phase 1 verification;
`phase3_t4_invariants.sql` covers hold expiry, reschedule, cancel and the
no-show policy; `phase3_t5_queue.sql` covers queue idempotency, waitlist claims
and duplicate waitlist joins. CI runs all four after `supabase db reset`.

PowerShell may display psql `NOTICE` lines as `NativeCommandError`; each test
prints `PASS` for every check and ends with `ROLLBACK`.

### Phase 3 acceptance script

`tests/phase3-acceptance/run.mjs` repeats the Phase 3 acceptance checks against
the real local stack, with no mocks: 50 simultaneous holds for one slot must
produce exactly one booking, the edge cases (lunch break, weekly off, holiday,
buffer, closing time) and the OTP dev/prod rule. It needs the Supabase stack and
a production build of the app:

```powershell
pnpm db:start
pnpm db:reset
pnpm db:seed
pnpm build

# API URL and keys from: pnpm exec supabase status -o env
$env:NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321"
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = "<local anon key>"
$env:SUPABASE_SERVICE_ROLE_KEY = "<local service_role key>"

$env:PORT = "3100"
pnpm start *> prod-server.log

$env:BASE_URL = "http://localhost:3100"
$env:SERVER_LOG = "prod-server.log"   # optional; enables the OTP log checks
node tests/phase3-acceptance/run.mjs   # or: --concurrency, --edges, --otp-prod
```

`--otp-dev` runs the development OTP check instead and needs a dev server
(`pnpm dev`, `NODE_ENV=development`) on another port. The script cleans up its
own holds, holiday row and rate-limit rows.

## Environment variables

Names only, copied from [`.env.example`](.env.example) into `.env.local` (never
committed):

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
RAZORPAY_KEY_ID
RAZORPAY_KEY_SECRET
RAZORPAY_WEBHOOK_SECRET
WHATSAPP_TOKEN
WHATSAPP_PHONE_NUMBER_ID
WHATSAPP_APP_SECRET
RESEND_API_KEY
JOB_RUNNER_SECRET
SESSION_SECRET
PLAYWRIGHT_BASE_URL
SEED_DATABASE_URL
```

Only `PLAYWRIGHT_BASE_URL` (optional), the three Supabase keys and
`SESSION_SECRET` are used so far; the payment, messaging and job-runner values
are reserved for the integrations added in later phases. Development uses test
payment keys and a fake notifier. Never commit real secrets.

`SESSION_SECRET` is used now: it signs the short-lived bearer token returned by
`POST /api/v1/me/session` and checked by `/api/v1/me/*` (My bookings). Use a
random value of at least 32 characters, keep it server-side only, and do not
reuse it for the job runner, Razorpay or WhatsApp. When it is missing or too
short, sign-in answers `503 SESSION_UNAVAILABLE` instead of weakening the
signature.

## Fresh clone workflow

```powershell
git clone <repository-url> bladebook
cd bladebook
corepack enable
pnpm install
Copy-Item .env.example .env.local   # fill in values when an integration needs them
pnpm dev
```

Before opening a pull request:

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, unit tests and the build on
every push and pull request against Node 22 with a frozen lockfile.

## Documentation

- [`docs/SPEC.md`](docs/SPEC.md): product and engineering specification
- [`docs/PHASES.md`](docs/PHASES.md): build phases and acceptance checks
- [`docs/PROGRESS.md`](docs/PROGRESS.md): current phase and next steps
- [`docs/SHOP.md`](docs/SHOP.md): real shop facts (unknowns stay blank)
- [`docs/UX-JOURNEYS.md`](docs/UX-JOURNEYS.md): journeys and wireframes
