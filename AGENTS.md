# BladeBook: project instructions

Mobile-first barber shop website: storefront, booking engine, automation engine.

## Where things are
- `docs/SHOP.md`: real shop facts. A blank value means unknown: ask, never invent.
- `docs/SPEC.md`: full specification. Read the sections your task touches before coding.
- `docs/PHASES.md`: the eight phases and their acceptance checks.
- `docs/PROGRESS.md`: current phase, what is done, what is next.

## Rules that always apply
1. The database rejects overlapping appointments (exclusion constraint).
2. Price, duration, availability and payment status are decided on the server.
3. No invented reviews, ratings, statistics or shop photos.
4. Booking messages need opt-in; marketing needs a separate opt-in.
5. Retries and duplicate webhooks never double-send, double-charge or double-book.
6. Payments are confirmed only by a signature-verified webhook.
7. Never read, write or print secrets. Add variable names to `.env.example`.
8. Development uses test payment keys and a fake notifier.
9. Money is integer paise; timestamps are UTC, shown in Asia/Kolkata.

## Stack
Next.js (App Router), strict TypeScript, Tailwind, shadcn/ui, Zod, Supabase (PostgreSQL),
Razorpay, WhatsApp Cloud API, Vitest, Playwright, pnpm.

## Commands (Phase 1 must create these scripts)
`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`

## Working rules
- One phase at a time. Stop for approval at the end of each.
- Small changes only. Deferred work goes in `docs/BACKLOG.md`.
- Done means code, tests, migration, docs, error and empty states.
- Never claim a check passed unless you ran it and saw the result.
- The developer commits and pushes. Agents never push.
