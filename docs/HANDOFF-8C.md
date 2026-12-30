# HoneyGlow handoff · Phase 8C

**30 December 2026 · Ready for local review.** The developer approved 8B. Review 8C before starting 8D. Keep hosting, payment collection and outbound customer messaging disabled.

## Current checkpoint

This checkpoint brings together shared sign-in, customer signup and the redesigned booking flow. Start at [Sign in](http://127.0.0.1:3000/login). Active staff use their email and go to the dashboard. Customers use their user ID and return to the storefront. Guests can book without an account or OTP. The [admin portal](http://127.0.0.1:3000/admin/login) is also available to staff.

If your laptop already has migration `20261230090000`, this update needs no further database changes. Otherwise follow the [local migration steps](#resume-on-another-computer).

### Booking and confirmation

Open [/book](http://127.0.0.1:3000/book) or [My bookings](http://127.0.0.1:3000/my-bookings) to review the updated layout. The shop card includes directions, hours and a call link. On phones it follows the booking panel.

Confirmation replaces the step tracker with the visit details, itemized total and actions to manage the booking, copy its reference or download a calendar event. The calendar file includes the service duration and shop address. It excludes the cleanup buffer and private guest link. No migration or new configuration is needed for this UI update.

### Local booking limits

Run `pnpm dev` and open [Book](http://127.0.0.1:3000/book) on the same computer for 1,000 booking attempts per rolling hour per loopback IP. Reserving a time and confirming each count as an attempt. Production builds and other devices use the configured limit, which defaults to 10. Keep the database setting unchanged because other actions also rely on it.

If the limit is reached, the server returns HTTP 429 with the wait in seconds. Booking shows a countdown in English or Tamil. At zero the customer can retry manually. The wait does not extend a five-minute hold. Choose another time if the hold expired. If the server cannot read the retry time, the page shows a wait message without an estimate.

### Local demo cleanup

On the office PC, the three seeded customers and their three appointments were removed along with the sample queue entry, waitlist entry and coupon. The three staff logins, 12 services, registered customer account, guest contact and both later confirmed bookings were preserved. The original 36 migrations remain applied.

Git carries the application and migration files. The cleanup affected only the office database. Pulling this revision on a laptop leaves its records intact. A fresh full demo seed still creates the original sample records. Avoid resetting or reseeding a database with visits you want to keep.

## Customer accounts

The profile icon in the storefront header opens [Sign in](http://127.0.0.1:3000/login). Choose [Create account](http://127.0.0.1:3000/signup) for a new customer. Successful signup or customer sign-in on these pages opens the homepage. Signed-in customers can open My bookings from the profile icon. The inline customer forms in booking and My bookings keep the current task open.

Owners and other active staff use their existing staff email and password on the same sign-in page. The server checks the staff record before redirecting to `/admin`, where existing role permissions apply. Public signup only creates customer profiles. The original staff login remains available for protected admin links. No additional schema change is required for the new screens.

Apply pending migrations to an existing checkout with `pnpm exec supabase migration up --local` after starting Docker and the local database. Migration 20261230090000 preserves existing rows and creates separate login identities. Never reset the demo. No new credentials are needed.

Open [My bookings](http://127.0.0.1:3000/my-bookings) or the final booking step and choose **Create account**. Each person chooses a unique, case-insensitive user ID and a password of at least 10 characters. Use 4–24 English letters, digits or underscores for the ID and start with a letter. Several accounts can share a phone. The existing limit of two upcoming appointments per mobile still applies across those accounts. Search for an exact @user_id in Admin → Customers.

Bookings made while signed in appear on that account across devices. Sign out on a shared device. The customer cookie lasts up to one hour. Guest bookings remain separate and require their original private links. There is no account recovery by phone or email. Save the user ID and password securely.

## Guest booking update

Confirm with a valid Indian mobile number. The number is unverified and grants no account access. The two optional opt-ins apply only to new contacts. Returning customers keep their settings. Keep live messaging off.

Choose **Copy private link** before closing the tab. Anyone with it can manage that one visit. My bookings keeps up to 20 links in session storage. **Clear this tab** forgets them locally. Saved links remain valid. For a lost link contact the salon. Guests have no access to loyalty, referrals or account settings.

No OTP provider is required. The former OTP and mobile sign-in routes are retired. Account authentication now uses `/api/v1/account`. Phone numbers alone never grant access to booking history. Private guest links stay separate from account history.

## Resume on another computer

Use the [BladeBook repository](https://github.com/shyam-528/BladeBook) on `main`. Start Docker Desktop and use Node.js 22 or later and pnpm 12.26.0. For an existing checkout, review `git status` and preserve local edits before pulling.

```powershell
git pull --ff-only origin main
git log -1 --oneline
pnpm install --frozen-lockfile
pnpm db:start
pnpm exec supabase migration up --local
pnpm exec supabase migration list --local
```

For a new checkout, follow [fresh clone setup](HANDOFF.md#4-commands-from-a-fresh-clone). Keep local settings in the ignored `apps/web/.env.local`. Git carries code and seed scripts. Each computer keeps its own appointments, accounts and environment settings.

| Local database | What to do before running `pnpm dev` |
|---|---|
| Existing 12-service demo | Verify migration `20261230090000` appears as applied. Keep existing data. |
| Older seeded demo with only Haircut and Beard trim | Run `pnpm db:seed:services` once. This adds missing services for demo Barber A while preserving appointments and existing prices. |
| Empty local development database | Run `pnpm db:seed` once to load the full demo, including all 12 services. |

Run `pnpm dev` from the repository root. Open [the storefront](http://127.0.0.1:3000/) and [check readiness](http://127.0.0.1:3000/api/ready). Use the same hostname throughout sign-in and booking so the browser sends the account cookie.

## What to review

1. [Home](http://127.0.0.1:3000/) supports English and Tamil, keyboard and swipe controls, live service selection and walk-ins. Choose a barber in the appointment panel or in booking. Old `/barbers` bookmarks redirect to Services.
2. [Services](http://127.0.0.1:3000/services) lists all 12 bookable services with icons and prices. Service durations and openings appear in booking. Ten [demo prices and durations](PROJECT-HANDOFF.md#local-demo-services) still need salon confirmation before launch.
3. [Booking](http://127.0.0.1:3000/book) starts with four choices. Use **See more (8)** to expand the list. **Show less** keeps selected services visible. Check [Hair Wash](http://127.0.0.1:3000/book?service=hair-wash) directly to verify preselection beyond the first four.
4. [Head Massage and Hair Wash](http://127.0.0.1:3000/book?service=head-massage&service=hair-wash) should quote ₹250 for 30 minutes. The server checks one qualified barber for the entire visit and applies one five-minute cleanup buffer. Only choosing a time creates a hold.
5. [My bookings](http://127.0.0.1:3000/my-bookings) supports repeat booking with fresh prices, a new time and fresh consent.
6. [Gallery](http://127.0.0.1:3000/gallery) uses an original tilting carousel with seven labelled Pexels samples. Check arrows, swipes, enlargement and Escape. Customer work stays separate and requires consent. The licensed React Bits component was unavailable. The current gallery needs no license key. See [asset and registry notes](PROJECT-HANDOFF.md#storefront-reference-update).

## Verification

The booking redesign passed lint, type checking and a production build. The default suite passed 2,529 tests with 18 skipped. Nine Chromium checks passed in `account.spec.ts` and `booking.spec.ts`, including the 360 px layout checks. The two tests that create appointments were excluded on the office database.

Separate Chromium checks used simulated booking writes to verify guest and signed-in confirmations, calendar downloads, copying the reference and switching to Tamil. For a visual check on a disposable database, confirm a visit and compare the service prices and total with the previous step. Check that the amount stays on one line in Tamil and that **Manage booking** opens the appropriate visit or account history.

### Earlier account checks

Lint, type checking and the production build passed. The default suite passed 2,521 tests and skipped 18 gated tests. The new [account integration test](../apps/web/lib/server/__integration__/customer-account.test.ts) passed separately on a fresh disposable stack with 36 migrations. Two accounts sharing one mobile saw only their own visits. Cross-account cancellation was rejected and history persisted after signing back in. The 17 fake-clock tests were not rerun for this update.

Mobile Chromium checks with simulated writes covered registration, sign-in, sign-out, guest confirmation, copying a private link and reopening it in another tab. After cleanup, the office server returned HTTP 200 for readiness, the booking page and the catalogue with 12 services.

See [progress](PROGRESS.md) for the local test runs and [GitHub Actions](https://github.com/shyam-528/BladeBook/actions) for remote checks. Use a disposable Supabase project for integration and booking tests that create data. The existing demo is for local review.

## Next session

Read [project instructions](../AGENTS.md), [progress](PROGRESS.md), the [phase plan](PHASES.md#honeyglow-local-improvement-sequence) and [backlog](BACKLOG.md). Seven of the ten planned improvements are implemented. Wait for approval before 8D, which covers audited cash and UPI settlement. Keep online payments dependent on verified webhooks. Customer haircut history and installable mobile support follow in 8E and 8F.
