# Progress

Current phase: Phase 1 - Foundation and design (in progress)

## Done

- T1: docs/UX-JOURNEYS.md - customer, barber and owner journeys; wireframes for every SPEC §9 page and §10 admin area; states, accessibility, assumptions and owner questions.
- T2: Repository scaffold - pnpm workspace, apps/web (Next.js 16 App Router, strict TS, Tailwind 4, shadcn/ui, ESLint, Prettier), Vitest + Testing Library, Playwright, health endpoint /api/health with tests, GitHub Actions CI, README, root scripts lint/typecheck/test/test:e2e/build.
- T3: Design tokens (exact SPEC §9 palette, fonts incl. Tamil fallback, 8 px grid, reduced motion), typed message catalogue, accessible base components with loading/empty/error states, dev-only component gallery blocked in production.
- T4: Database foundation - supabase config, 11 migrations, 30 tables across all SPEC §5 groups with RLS on every table, least-privilege grants, the no_double_booking exclusion constraint, status-flow triggers, append-only loyalty_ledger/audit_log, SPEC §6 settings defaults, local SQL verification suite, and a database job in CI. Verified with `supabase db reset` plus the SQL suite.

## Remaining in Phase 1

- T5: Synthetic seed data, blocked in production.
- T6: ER diagram generated from the real schema.
- T7: Tester verification of the Phase 1 acceptance checks.
- T8: Reviewer pass against SPEC §2/§5 and Phase 1.
- Lead: final pnpm lint/typecheck/test, PROGRESS update, acceptance report.

## Notes

- Environment: Node 26 local, Node 22 in CI, pnpm 12.26.0, Docker available for local Supabase.
- Deferred items live in docs/BACKLOG.md.
- Handoff for continuing on another machine: docs/HANDOFF.md.
