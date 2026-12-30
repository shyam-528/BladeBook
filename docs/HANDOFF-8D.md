# HoneyGlow handoff · Phase 8D

**Phase 8D approved.** Eight of the ten planned improvements are complete. The next phase is 8E, customer haircut history and preferences. Keep live payments, webhooks, outbound messaging and public hosting disabled.

## Run locally

For an existing checkout on `main`, preserve any local edits first. Start Docker Desktop and run these commands from the repository root.

```powershell
git pull --ff-only origin main
pnpm install --frozen-lockfile
pnpm db:start
pnpm exec supabase migration up --local
pnpm exec supabase migration list --local
pnpm dev
```

Verify that [migration 20261230120000](../supabase/migrations/20261230120000_desk_receipts.sql) is applied locally before using Today or Money. The office database already has it. A laptop keeps its own accounts, appointments and receipts. No new keys or database reset are needed. For a new checkout, see [setup and demo data](HANDOFF-8C.md#resume-on-another-computer).

## Review the payment flow

1. Open [Today](http://127.0.0.1:3000/admin). Use a test visit in a disposable database when confirming a payment. The owner and receptionist can record payments for any eligible visit. A barber can record only their own assigned appointments.
2. Choose **Collect** on an unpaid appointment. Check the name and balance. Select **Cash** or **UPI**. Verify the actual credit in the shop's UPI app before selecting **Confirm payment**. This records a receipt. It does not transfer money or verify a bank transaction.
3. The board shows **Paid**. The visit keeps its current progress. A captured deposit reduces the amount due. A pending online payment, refund or stale amount requires review. An expired, cancelled, future-day or no-show visit cannot be settled.
4. Owners and receptionists can open [Money](http://127.0.0.1:3000/admin/money) to see gross collections, Cash, UPI and outstanding balances. Select a shop date to check or collect outstanding balances for that day. Cash-up shows net totals after processed refunds.
5. [All payments](http://127.0.0.1:3000/admin/money?tab=payments&history=all) includes online and counter records across dates, newest entries first, 25 per page. The receiver is separate from the barber. Receipts count on the day received in Asia/Kolkata.

## Integrity and scope

The authenticated database function locks the appointment, checks active staff and chair ownership, computes integer paise from the appointment and payment records, and inserts the receipt and audit entry together. Each appointment can have one counter receipt. The server rejects stale balances. A repeated request cannot change a previous receipt. Barbers receive scoped balances without access to the shop ledger.

Gateway confirmation still requires a verified webhook. Desk receipts use the separate `desk` provider and stay out of gateway reconciliation. Split payments and receipt corrections remain in the [backlog](BACKLOG.md). No live credentials, customer records or database contents belong in Git.

## Checks

Local verification before the CI fixes passed type checking, lint and the production build. Vitest passed 2,554 tests with 18 skipped. The database checks passed and rolled back. Component tests covered both payment methods and ledger pagination. The signed-in payment walkthrough was not verified in the browser. See [GitHub Actions](https://github.com/shyam-528/BladeBook/actions/workflows/ci.yml) for the combined checks on each revision.

Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. The SQL verification uses test fixtures inside a transaction and rolls back. Run it against the migrated local database from PowerShell.

```powershell
Get-Content -Raw supabase/tests/desk_receipts.sql | docker exec -i supabase_db_bladebook psql -X -U postgres -d postgres -v ON_ERROR_STOP=1
```

## Next session

Read [AGENTS.md](../AGENTS.md), [progress](PROGRESS.md), the [phase plan](PHASES.md#honeyglow-local-improvement-sequence) and the [backlog](BACKLOG.md). Phase 8E has not started. Limit visit history to authorized users, keep accounts with a shared mobile number separate, and require specific permission for customer photos. Pause for review after 8E before beginning the installable web app in 8F.
