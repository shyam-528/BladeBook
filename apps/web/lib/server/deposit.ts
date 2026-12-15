import { decideDeposit, NO_DEPOSIT, type DepositDecision } from "@/lib/domain/policies";
import { getBookingSettings, listNoShowStartsAt, type BookingSettings } from "@/lib/data/booking";

/**
 * A8: the deposit decision for one customer (Phase 3 rule, charged in Phase 4).
 *
 * Pure rule in `lib/domain/policies.ts`; this module only loads its inputs
 * (settings and the customer's no-show timestamps inside the window) and passes
 * the current time in.
 *
 * A data failure answers "no deposit": the policy is informational, and a
 * broken read must never block a booking or invent a charge. The payment
 * initiation treats a settings failure separately (it cannot know the amount),
 * so this fallback only ever removes a charge, never adds one.
 */
export async function depositForCustomer(
  customerId: string,
  now: Date,
  loadedSettings?: BookingSettings,
): Promise<DepositDecision> {
  const settings =
    loadedSettings === undefined ? await getBookingSettings() : { status: "ok" as const, data: loadedSettings };

  if (settings.status === "error") {
    return NO_DEPOSIT;
  }

  const windowMs = settings.data.depositNoShowWindowDays * 86_400_000;
  const sinceIso = new Date(now.getTime() - windowMs).toISOString();
  const noShows = await listNoShowStartsAt(customerId, sinceIso);

  if (noShows.status === "error") {
    return NO_DEPOSIT;
  }

  return decideDeposit(
    noShows.data,
    {
      depositAfterNoShows: settings.data.depositAfterNoShows,
      noShowWindowDays: settings.data.depositNoShowWindowDays,
      depositPaise: settings.data.depositPaise,
    },
    now,
  );
}
