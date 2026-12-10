# Progress

Current phase: Phase 2 - Public website (in progress)

## Phase 1 - COMPLETE (approved by the developer)

- T1-T8 done and verified: UX journeys and wireframes, repo scaffold with CI and health endpoint, design tokens and base components, 30-table schema with RLS and the no_double_booking constraint, guarded synthetic seed data, ER diagram, tester verification, reviewer pass with fix rounds.
- Post-approval: three extra database tests added to supabase/tests/rls_and_constraints.sql - cancelled/expired/completed appointments release their slot, blocked_until enforces the clean-up buffer, loyalty_ledger and audit_log reject update/delete. All PASS.
- Final checks at approval: pnpm lint, pnpm typecheck, pnpm test (50 tests), pnpm build - all green.

## Phase 2 - Public website (in progress)

Plan: T1 layout shell, T2 Home, T3 Services, T4 Barbers, T5 Gallery, T6 Contact and policies, T7 local SEO, T8 tester + reviewer.
Acceptance: works from 360 px to desktop, Lighthouse targets met, no invented content.

- T1: Public layout shell - done. Header, footer, fixed mobile bottom bar, policy placeholders, 66 tests.
- T2: Home page - done. DB-fed services and barbers via an anon-key-only server client, hero, gallery/reviews placeholders hidden in production, map/hours/contact, 94 tests and 9 e2e.
- T3: Services page - done. DB-fed catalogue with category grouping, book links (/book?service=slug), 107 tests and 12 e2e.
- T4: Barbers page - done. Directory from staff_public with photo placeholders, skills, working days (Tuesday off), holidays and a next-free-slot placeholder; 138 tests and 16 e2e. Follow-up: anon access to staff_services (skills) fixed by a backend migration round.
- T5: Gallery page - in progress (frontend).

## Notes

- Environment: Node 26 local, Node 22 in CI, pnpm 12.26.0, Docker available for local Supabase.
- Deferred items live in docs/BACKLOG.md.
- Handoff for continuing on another machine: docs/HANDOFF.md.
- Open owner questions for later phases: docs/UX-JOURNEYS.md §9.
