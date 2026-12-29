# HoneyGlow handoff · Phase 8C

**29 December 2026 · Ready for local review.** The developer approved 8B. Review 8C before starting 8D. Keep hosting, live OTPs, payment collection and outbound customer messaging disabled.

## Resume on another computer

Use the [BladeBook repository](https://github.com/shyam-528/BladeBook) on `main`. Start Docker Desktop and use Node.js 22 or later and pnpm 12.26.0. For an existing checkout, review `git status` and preserve local edits before pulling.

```powershell
git pull --ff-only origin main
pnpm install --frozen-lockfile
pnpm db:start
```

For a new checkout, follow [fresh clone setup](HANDOFF.md#4-commands-from-a-fresh-clone). Keep local settings in the ignored `apps/web/.env.local`. Git carries code and seed scripts. Each computer keeps its own appointments, accounts and environment settings.

| Local database | What to do before running `pnpm dev` |
|---|---|
| Existing 12-service demo | Start the app directly. |
| Older seeded demo with only Haircut and Beard trim | Run `pnpm db:seed:services` once. This adds missing services for demo Barber A while preserving appointments and existing prices. |
| Empty local development database | Run `pnpm db:seed` once to load the full demo, including all 12 services. |

Avoid resetting an existing database. This revision needs no schema migration.

## What to review

1. [Home](http://127.0.0.1:3000/) supports English and Tamil, keyboard and swipe controls, live service selection and walk-ins. Choose a barber in the appointment panel or in booking. Old `/barbers` bookmarks redirect to Services.
2. [Services](http://127.0.0.1:3000/services) lists all 12 bookable services with icons and prices. Service durations and openings appear in booking. Ten [demo prices and durations](PROJECT-HANDOFF.md#local-demo-services) still need salon confirmation before launch.
3. [Booking](http://127.0.0.1:3000/book) starts with four choices. Use **See more (8)** to expand the list. **Show less** keeps selected services visible. Check [Hair Wash](http://127.0.0.1:3000/book?service=hair-wash) directly to verify preselection beyond the first four.
4. [Head Massage and Hair Wash](http://127.0.0.1:3000/book?service=head-massage&service=hair-wash) should quote ₹250 for 30 minutes. The server checks one qualified barber for the entire visit and applies one five-minute cleanup buffer. Only choosing a time creates a hold.
5. [My bookings](http://127.0.0.1:3000/my-bookings) supports repeat booking with fresh prices, a new time and fresh consent.
6. [Gallery](http://127.0.0.1:3000/gallery) uses an original tilting carousel with seven labelled Pexels samples. Check arrows, swipes, enlargement and Escape. Customer work stays separate and requires consent. The licensed React Bits component was unavailable. The current gallery needs no license key. See [asset and registry notes](PROJECT-HANDOFF.md#storefront-reference-update).

## Verification

The final local build, lint, typecheck and 2,573 unit and component tests passed. The 17 gated database integration tests were skipped on this run. The compact booking change passed 25 focused browser checks. Earlier, all 12 services returned available slots in a read-only calendar check.

See [progress](PROGRESS.md) for the local test runs and [GitHub Actions](https://github.com/shyam-528/BladeBook/actions) for remote checks. Use a disposable Supabase project for integration and booking tests that create data. The existing demo is for local review.

## Next session

Read [project instructions](../AGENTS.md), [progress](PROGRESS.md), the [phase plan](PHASES.md#honeyglow-local-improvement-sequence) and [backlog](BACKLOG.md). Seven of the ten planned improvements are implemented. Wait for approval before 8D, which covers audited cash and UPI settlement. Keep online payments dependent on verified webhooks. Customer haircut history and installable mobile support follow in 8E and 8F.
