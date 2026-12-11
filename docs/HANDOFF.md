# Handoff: continue BladeBook on another machine

Last updated: 2026-12-11. Phase 1 approved; Phase 2 (public website) complete and awaiting approval. Next: Phase 3 (booking engine).

## 1. What is already built

| Area | State |
|---|---|
| Product design | `docs/UX-JOURNEYS.md`: journeys, wireframes for every page and admin area, states, accessibility, open questions |
| App scaffold | pnpm workspace, `apps/web` (Next.js 16 App Router, strict TS, Tailwind 4, shadcn/ui, ESLint, Prettier) |
| Tests | Vitest + Testing Library (37 tests), Playwright smoke tests |
| Health endpoint | `GET /api/health` returning 200 JSON, covered by unit and e2e tests |
| Design system | Palette, fonts, spacing/radius/motion tokens, message catalogue, base components |
| Database | `supabase/`: 30 tables, RLS on all, `no_double_booking` exclusion constraint, status-flow triggers, settings defaults, SQL verification suite |
| CI | `.github/workflows/ci.yml`: lint, typecheck, test, build, Playwright, database migration job |

Phase 2 is finished: the storefront (home, services, barbers, gallery, contact, policies, SEO) is built and verified (Lighthouse mobile Perf 90-100, A11y 96-100, SEO 100). Remaining: developer approval, then Phase 3 (booking engine).

## 2. Moving the project to another PC

The folder is the project. Either copy/sync it (it currently lives inside OneDrive) or, better, use git:

- Never copy `node_modules/`, `.next/`, Playwright browsers - reinstall on the new machine.
- Never copy secrets through git. `.env.local` is ignored; recreate it on the new machine.
- Do not run both machines on the same OneDrive folder at the same time.

### GitHub repository

Already pushed: https://github.com/shyam-528/BladeBook (`main` tracks `origin/main`). For later changes, commit and push from the project folder:

```powershell
git add .
git status            # confirm .env.local is NOT listed
git commit -m "describe the change"
git push
```

Agents never push in this project - the developer does.

`.gitignore` already excludes `node_modules/`, `.next/`, `.env.*` (except `.env.example`), coverage, Playwright output and Supabase temp files. The repository can be private or public - nothing secret is committed.

### Set up the new machine (laptop)

Install once:

1. **Git**
2. **Node.js 22 or newer** (CI uses 22; a newer LTS works)
3. **pnpm** - `corepack enable` (the repo pins `packageManager` in `package.json`)
4. **Docker Desktop** - needed for local Supabase
5. **Playwright browser** - after install, `pnpm --filter web exec playwright install chromium`

Then:

```powershell
git clone https://github.com/shyam-528/BladeBook.git
cd BladeBook
pnpm install

# Environment: copy .env.example to .env.local, then fill local Supabase values
Copy-Item .env.example .env.local
pnpm db:start
pnpm exec supabase status     # copy API URL / anon key / service role key into .env.local
pnpm db:reset                # applies all migrations to an empty database

# Verify
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
```

If Docker is not installed, the app still runs, but the database and its tests do not.

## 3. How to continue the agent work on the laptop

Start OpenCode in the project folder and paste:

> Read AGENTS.md, docs/PROGRESS.md and docs/HANDOFF.md first. Phase 2 is complete and awaiting approval. If I approve it, start Phase 3 (booking engine) from docs/PHASES.md. Keep one writing subagent at a time and stop for approval at the end of each phase.

`docs/PROGRESS.md` is the live status file; `docs/PHASES.md` has the phase acceptance checks; `docs/SPEC.md` is the full specification.

## 4. Decisions and notes to carry over

- Local Supabase (Docker) is the development database; no hosted Supabase project yet.
- CI uses the full Supabase stack for the migration job because `auth.users` and Supabase roles come from it.
- ESLint is pinned to 9 because `eslint-config-next` plugins do not support 10 yet.
- Node 26 locally, Node 22 in CI; `engines` allows `>=22`.
- shadcn components are hand-written in shadcn style (the registry is not reachable offline).
- The dev component gallery at `/dev/components` is 404 in production.
- Deferred items are in `docs/BACKLOG.md`.

## 5. Open questions for the owner (not blocking Phase 1)

Listed in `docs/UX-JOURNEYS.md` §9, e.g.: 7 AM-8 PM shop hours vs. Barber A's 9-6 shift, barber working days, real logo/photos, map pin, cancellation policy text, deposit handling.
