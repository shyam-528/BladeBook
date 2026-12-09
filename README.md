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
| `pnpm db:status` | Show local URLs and keys |
| `pnpm db:stop` | Stop the local stack |

Local endpoints after `pnpm db:start`: API <http://127.0.0.1:54321>, database
`127.0.0.1:54322` (user `postgres`, password `postgres`), Studio
<http://127.0.0.1:54323>.

Migrations live in `supabase/migrations/` and are applied in filename order.
`supabase/config.toml` holds the local project configuration. Seeding is
disabled until the seed task lands.

To verify the constraints and row-level security against a running database:

```powershell
Get-Content -Raw supabase/tests/rls_and_constraints.sql |
  docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

PowerShell may display psql `NOTICE` lines as `NativeCommandError`; the test
prints `PASS` for each check and ends with `ROLLBACK`.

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
PLAYWRIGHT_BASE_URL
```

Only `PLAYWRIGHT_BASE_URL` (optional) is used so far; the rest are reserved for
the integrations added in later phases. Development uses test payment keys and a
fake notifier. Never commit real secrets.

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
