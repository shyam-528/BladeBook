# Progress

Current phase: Phase 2 - Public website - COMPLETE, waiting for developer approval

## Phase 1 - COMPLETE (approved)

- T1-T8 done and verified: UX journeys and wireframes, repo scaffold with CI and health endpoint, design tokens and base components, 30-table schema with RLS and the no_double_booking constraint, guarded synthetic seed data, ER diagram, tester verification, reviewer pass with fix rounds.
- Post-approval: three extra database tests (slot release on cancel/expire/complete, buffer via blocked_until, append-only ledger).

## Phase 2 - COMPLETE (awaiting approval)

Acceptance: works from 360 px to desktop, Lighthouse targets met, no invented content.

- T1: Layout shell - header, footer, fixed mobile bottom bar, policy placeholders.
- T2: Home - DB-fed services and barbers, hero, placeholders hidden in production, map/hours/contact.
- T3: Services - DB-fed catalogue, category grouping, book links.
- T4: Barbers - staff_public directory, skills, working days, holidays, next-free-slot placeholder; follow-up migration for public staff_services read.
- T5: Gallery - consent note, honest empty state, no invented photos.
- T6: Contact and policy pages - call/WhatsApp/directions, real drafts with owner/legal markers.
- T7: Local SEO - metadata template, HairSalon JSON-LD (real facts only), sitemap, robots, single-source NAP.
- T8a: Tester verification - Lighthouse mobile Perf 90-100, A11y 96-100, SEO 100, LCP <= 1.1 s; no overflow at 360/768/1280; no invented content. Fix round: contrast 6.44:1, 44 px touch targets, production policy markers, /barbers CLS.
- T8b: Reviewer pass - no blockers; should-fix fixes (empty labels hidden in production, shop facts single-sourced, staff_services anon-access tests added).
- Final lead checks: pnpm lint PASS, pnpm typecheck PASS, pnpm test PASS (217 tests), pnpm build PASS.

Known caveats: one throttled /barbers CLS sample 0.105 (median 0); gallery empty and in the sitemap; policy text needs owner/legal input; who is bookable in the staff directory is undecided.

## Next

- Developer approval of Phase 2, then Phase 3 (booking engine) after `/phase 3`.

## Notes

- Environment: Node 26 local, Node 22 in CI, pnpm 12.26.0, Docker available for local Supabase.
- Deferred items live in docs/BACKLOG.md.
- Handoff for continuing on another machine: docs/HANDOFF.md.
- Open owner questions for later phases: docs/UX-JOURNEYS.md §9.
