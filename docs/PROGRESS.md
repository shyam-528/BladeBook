# Progress

Current phase: Phase 1 - Foundation and design - COMPLETE, waiting for developer approval

## Done

- T1: docs/UX-JOURNEYS.md - customer, barber and owner journeys; wireframes for every SPEC §9 page and §10 admin area; states, accessibility, assumptions and owner questions.
- T2: Repository scaffold - pnpm workspace, apps/web (Next.js 16 App Router, strict TS, Tailwind 4, shadcn/ui, ESLint, Prettier), Vitest + Testing Library, Playwright, health endpoint /api/health with tests, GitHub Actions CI, README, root scripts lint/typecheck/test/test:e2e/build.
- T3: Design tokens (exact SPEC §9 palette, fonts incl. Tamil fallback, 8 px grid, reduced motion), typed message catalogue, accessible base components with loading/empty/error states, dev-only component gallery blocked in production.
- T4: Database foundation - supabase config, migrations, 30 tables across all SPEC §5 groups with RLS on every table, least-privilege grants, the no_double_booking exclusion constraint, status-flow triggers, append-only loyalty_ledger/audit_log, SPEC §6 settings defaults, local SQL verification suite, and a database job in CI.
- T5: Synthetic seed data - supabase/seed.sql plus scripts/seed.mjs (`pnpm db:seed`) with a three-layer production guard. Verified locally: seed loads after db:reset, re-runs refuse, production and non-local targets are blocked.
- T6: docs/ER-DIAGRAM.md - Mermaid ER diagrams per SPEC §5 group generated from the live schema (30 tables, 41 FKs, RLS on all), table index and notes.
- T7: Tester verification - all Phase 1 acceptance checks PASS with independent SQL tests (overlap/status/RLS), seed guard checks, health endpoint, e2e accessibility, CI static validation. Added supabase/tests/phase1_acceptance_verify.sql.
- T8 + fix rounds: Reviewer found no blockers; all 4 should-fix items fixed and re-verified:
  - security hardening migration (public catalogue readable by anon+authenticated; staff_public view keeps contact data private; barber updates limited to status/progress; customer update guard tightened; payments/refunds no longer deletable; CI runs both SQL suites; SEED_DATABASE_URL documented).
  - development placeholder hidden in production (HomeContent nodeEnv prop, covered by tests).
  Final lead checks: pnpm lint PASS, pnpm typecheck PASS, pnpm test PASS (50 tests), pnpm build PASS.

## Next

- Developer approval of Phase 1, then Phase 2 (public website) after `/phase 2`.

## Notes

- Environment: Node 26 local, Node 22 in CI, pnpm 12.26.0, Docker available for local Supabase.
- Deferred items live in docs/BACKLOG.md.
- Handoff for continuing on another machine: docs/HANDOFF.md.
- Open owner questions for later phases: docs/UX-JOURNEYS.md §9.
