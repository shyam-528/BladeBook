import { messageKeys } from "@/lib/automation/keys";
import { AUTOMATION_RULE } from "@/lib/automation/rules";
import {
  isPaidVisit,
  REFERRAL_REWARD_POINTS,
  rewardVisitAppointmentId,
  summariseLoyalty,
  type LoyaltyEntry,
} from "@/lib/domain/loyalty";
import {
  createCustomer,
  findCustomerById,
  findCustomerByMobile,
  getBookingSettings,
  insertAuditLog,
  SETTINGS_DEFAULTS,
} from "@/lib/data/booking";
import {
  countReferralsFor,
  findReferralForReferredCustomer,
  findVisitAppointment,
  insertLoyaltyEntry,
  insertReferral,
  listAppointmentPaymentStatuses,
  listCompletedAppointmentsMissingLoyalty,
  listCompletedVisits,
  listLoyaltyEntries,
  listOpenReferrals,
  markReferralExpired,
  markReferralQualified,
  markReferralRewarded,
  type ReferralRecord,
} from "@/lib/data/loyalty";
import { enqueueNotification } from "@/lib/data/outbox";
import { serviceError, type ServiceResult } from "@/lib/server/errors";
import { requireSession } from "@/lib/server/session";
import { normalizeIndianMobile, isUuid } from "@/lib/server/validation";
import { recordAutomationEnqueueFailure, resolveRuleMessage } from "./automation-message";

/**
 * Loyalty (A20) and referrals (A21), Phase 7 T2.
 *
 * ## Loyalty
 *
 * A completed visit appends one `earn` entry (+1) to the append-only ledger.
 * The unique index on (customer, appointment, kind) makes a replay a no-op,
 * and the reward is derived from the ledger itself: when a 10th earn has no
 * `redeem` yet, a -10 entry is written against that visit and the A20 message
 * is enqueued (never sent here). A crashed reward is therefore repaired by the
 * next completion or by the healing sweep, and a replay can never issue two.
 *
 * ## Referrals
 *
 * A referral is credited only when the referred friend completes the first
 * PAID visit after the referral was made. The guarded
 * pending -> qualified -> rewarded updates let exactly one request win; the
 * two `adjust` credits are keyed on the qualifying appointment, so even a
 * retry that loses the guard inserts nothing twice. Messages are enqueued for
 * both sides; the worker re-checks marketing consent.
 *
 * Best effort by design: a completed visit or a submitted referral must not
 * fail because a ledger row or a message could not be written. Failures are
 * reported in the outcome and recorded in the audit log.
 */

const ENTRY_LIMIT = 500;

export interface VisitRewardOutcome {
  appointmentId: string;
  /** "skipped": not a completed visit (cancelled, no-show, unknown, ...). */
  earn: "inserted" | "duplicate" | "skipped" | "failed";
  reward: "issued" | "existing" | "none" | "failed";
  referral: "credited" | "duplicate" | "none" | "failed";
}

/**
 * Credits one completed visit: the loyalty stamp and reward, then the
 * referral when this is the friend's first paid visit. Called after the
 * staff completion action succeeded (and by the healing sweep); never throws.
 */
export async function recordCompletedVisit(
  appointmentId: string,
  now: Date = new Date(),
): Promise<VisitRewardOutcome> {
  const outcome: VisitRewardOutcome = {
    appointmentId,
    earn: "skipped",
    reward: "none",
    referral: "none",
  };

  try {
    const appointment = await findVisitAppointment(appointmentId);

    if (appointment.status === "error" || appointment.data === null) {
      outcome.earn = appointment.status === "error" ? "failed" : "skipped";
      return outcome;
    }

    // Only a completed visit earns anything. Cancelled and no-show rows are
    // never credited, even if a caller names them directly.
    if (appointment.data.status !== "completed") {
      return outcome;
    }

    const earned = await insertLoyaltyEntry({
      customerId: appointment.data.customerId,
      appointmentId: appointment.data.id,
      kind: "earn",
      points: 1,
      reason: "completed_visit",
    });

    if (earned.status === "error") {
      outcome.earn = "failed";
      return outcome;
    }

    outcome.earn = earned.data.inserted ? "inserted" : "duplicate";
    outcome.reward = await issueRewardIfDue(appointment.data.customerId, now);
    outcome.referral = await creditReferralFor(appointment.data.customerId, now);
  } catch {
    // The caller's action already succeeded; a lost reward is healed by the
    // sweep and reported here instead of thrown.
    outcome.earn = "failed";
  }

  return outcome;
}

/**
 * Writes the 10th-visit reward when the ledger says one is due but missing,
 * and (re)queues its A20 message under a dedupe key, so a failed enqueue is
 * retried by a later pass without a second message.
 */
async function issueRewardIfDue(
  customerId: string,
  now: Date,
): Promise<VisitRewardOutcome["reward"]> {
  const entries = await listLoyaltyEntries(customerId, ENTRY_LIMIT);

  if (entries.status === "error") {
    return "failed";
  }

  const rewardAppointmentId = rewardVisitAppointmentId(entries.data);

  if (rewardAppointmentId === null) {
    return "none";
  }

  const summary = summariseLoyalty(entries.data);
  const issued = await insertLoyaltyEntry({
    customerId,
    appointmentId: rewardAppointmentId,
    kind: "redeem",
    points: -summary.stampsRequired,
    reason: "reward_10_visits",
  });

  if (issued.status === "error") {
    return "failed";
  }

  await enqueueLoyaltyMessage({
    customerId,
    appointmentId: rewardAppointmentId,
    stamps: summary.stampsRequired,
    now,
  });

  return issued.data.inserted ? "issued" : "existing";
}

async function enqueueLoyaltyMessage(input: {
  customerId: string;
  appointmentId: string;
  stamps: number;
  now: Date;
}): Promise<void> {
  const [customer, message] = await Promise.all([
    findCustomerById(input.customerId),
    resolveRuleMessage(AUTOMATION_RULE.loyalty, AUTOMATION_RULE.loyalty),
  ]);

  if (
    customer.status === "error" ||
    customer.data === null ||
    customer.data.mobile.trim().length === 0 ||
    message.status === "error"
  ) {
    await recordAutomationEnqueueFailure({
      entityTable: "loyalty_ledger",
      entityId: input.appointmentId,
      appointmentId: input.appointmentId,
      customerId: input.customerId,
      ruleCode: AUTOMATION_RULE.loyalty,
      dedupeKey: messageKeys.loyalty(input.customerId, input.appointmentId),
      errorCode: "prerequisite_failed",
    });
    return;
  }

  const enqueued = await enqueueNotification({
    dedupeKey: messageKeys.loyalty(input.customerId, input.appointmentId),
    customerId: customer.data.id,
    appointmentId: input.appointmentId,
    templateId: message.data.templateId,
    channel: message.data.channel,
    recipient: customer.data.mobile,
    payload: {
      stamp_count: String(input.stamps),
      reward_line: "You earned your 10-visit reward - it is ready to use at the shop!",
    },
    scheduledAt: input.now.toISOString(),
    messageKind: "utility",
  });

  if (enqueued.status === "error") {
    await recordAutomationEnqueueFailure({
      entityTable: "loyalty_ledger",
      entityId: input.appointmentId,
      appointmentId: input.appointmentId,
      customerId: input.customerId,
      ruleCode: AUTOMATION_RULE.loyalty,
      dedupeKey: messageKeys.loyalty(input.customerId, input.appointmentId),
      errorCode: "enqueue_failed",
    });
  }
}

// ---------------------------------------------------------------------------
// Referrals
// ---------------------------------------------------------------------------

/** The first completed paid visit of a customer, oldest first, or null. */
async function firstPaidVisit(
  customerId: string,
): Promise<{ id: string; startsAt: string } | null> {
  const visits = await listCompletedVisits(customerId, 50);

  if (visits.status === "error") {
    return null;
  }

  for (const visit of visits.data) {
    const payments = await listAppointmentPaymentStatuses(visit.id);

    if (payments.status === "error") {
      return null;
    }

    if (isPaidVisit({ status: visit.status, paymentStatuses: payments.data })) {
      return { id: visit.id, startsAt: visit.startsAt };
    }
  }

  return null;
}

/**
 * Credits a referral once its friend has a qualifying paid visit.
 *
 * The qualifying visit is the friend's first completed paid visit, and only
 * when the referral was made before that visit started - referring an existing
 * customer cannot farm points. Safe to re-run: the status guards pick one
 * winner and the appointment-keyed ledger entries make the credits unique.
 */
async function creditReferralFor(
  referredCustomerId: string,
  now: Date,
): Promise<VisitRewardOutcome["referral"]> {
  const found = await findReferralForReferredCustomer(referredCustomerId);

  if (found.status === "error") {
    return "failed";
  }

  if (found.data === null || found.data.status === "rewarded" || found.data.status === "expired") {
    return found.data?.status === "rewarded" ? "duplicate" : "none";
  }

  return creditReferral(found.data, now);
}

async function creditReferral(
  referral: ReferralRecord,
  now: Date,
): Promise<VisitRewardOutcome["referral"]> {
  if (referral.status === "rewarded") {
    return "duplicate";
  }

  const visit = await firstPaidVisit(referral.referredCustomerId);

  if (visit === null) {
    return "none";
  }

  if (Date.parse(referral.createdAt) > Date.parse(visit.startsAt)) {
    // Referred after the visit: it can never qualify (referring an existing
    // customer must not farm points). Expiring keeps the sweep bounded.
    await markReferralExpired(referral.id);
    return "none";
  }

  if (referral.status === "pending") {
    const qualified = await markReferralQualified(referral.id, now.toISOString());

    if (qualified.status === "error") {
      return "failed";
    }

    if (qualified.data === false) {
      // Another request qualified it first; it may be mid-credit. Continue
      // idempotently instead of declaring success.
      const again = await findReferralForReferredCustomer(referral.referredCustomerId);

      if (again.status === "error") {
        return "failed";
      }

      if (again.data === null) {
        return "none";
      }

      if (again.data.status === "rewarded") {
        return "duplicate";
      }
    }
  }

  const [toFriend, toReferrer] = await Promise.all([
    insertLoyaltyEntry({
      customerId: referral.referredCustomerId,
      appointmentId: visit.id,
      kind: "adjust",
      points: REFERRAL_REWARD_POINTS,
      reason: "referral_welcome",
    }),
    insertLoyaltyEntry({
      customerId: referral.referrerCustomerId,
      appointmentId: visit.id,
      kind: "adjust",
      points: REFERRAL_REWARD_POINTS,
      reason: "referral_reward",
    }),
  ]);

  if (toFriend.status === "error" || toReferrer.status === "error") {
    return "failed";
  }

  const rewarded = await markReferralRewarded(
    referral.id,
    REFERRAL_REWARD_POINTS,
    now.toISOString(),
  );

  if (rewarded.status === "error") {
    return "failed";
  }

  await enqueueReferralMessages(referral, visit.id, now);

  return rewarded.data ? "credited" : "duplicate";
}

async function enqueueReferralMessages(
  referral: ReferralRecord,
  appointmentId: string,
  now: Date,
): Promise<void> {
  const message = await resolveRuleMessage(AUTOMATION_RULE.referral, AUTOMATION_RULE.referral);

  if (message.status === "error") {
    await recordAutomationEnqueueFailure({
      entityTable: "referrals",
      entityId: referral.id,
      appointmentId,
      ruleCode: AUTOMATION_RULE.referral,
      errorCode: "prerequisite_failed",
    });
    return;
  }

  const recipients: { customerId: string; creditLine: string }[] = [
    {
      customerId: referral.referrerCustomerId,
      creditLine: `your friend completed their first visit, so you earned ${REFERRAL_REWARD_POINTS} points.`,
    },
    {
      customerId: referral.referredCustomerId,
      creditLine: `welcome! A friend referred you, so you earned ${REFERRAL_REWARD_POINTS} points.`,
    },
  ];

  for (const recipient of recipients) {
    const customer = await findCustomerById(recipient.customerId);

    if (
      customer.status === "error" ||
      customer.data === null ||
      customer.data.mobile.trim() === ""
    ) {
      await recordAutomationEnqueueFailure({
        entityTable: "referrals",
        entityId: referral.id,
        appointmentId,
        customerId: recipient.customerId,
        ruleCode: AUTOMATION_RULE.referral,
        dedupeKey: messageKeys.referral(referral.id, recipient.customerId),
        errorCode: "prerequisite_failed",
      });
      continue;
    }

    const enqueued = await enqueueNotification({
      dedupeKey: messageKeys.referral(referral.id, recipient.customerId),
      customerId: customer.data.id,
      appointmentId,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: customer.data.mobile,
      payload: {
        credit_line: recipient.creditLine,
      },
      scheduledAt: now.toISOString(),
      // A referral credit is a marketing-style message: it needs the separate
      // marketing opt-in, quiet hours and the monthly cap (SPEC §2 rule 4).
      messageKind: "marketing",
    });

    if (enqueued.status === "error") {
      await recordAutomationEnqueueFailure({
        entityTable: "referrals",
        entityId: referral.id,
        appointmentId,
        customerId: recipient.customerId,
        ruleCode: AUTOMATION_RULE.referral,
        dedupeKey: messageKeys.referral(referral.id, recipient.customerId),
        errorCode: "enqueue_failed",
      });
    }
  }
}

export interface ReferralSubmitResult {
  /** Always true for an accepted number; the API stays non-committal. */
  submitted: true;
}

/**
 * POST /api/v1/me/referrals: a customer submits a friend's mobile.
 *
 * The answer never says whether that number already belongs to a customer or
 * was already referred - both would be an enumeration oracle. The referral row
 * is the record; a duplicate (unique referred_customer_id) is reported as
 * submitted too. Credits only happen later, after the friend's first paid
 * visit. Rate limiting is the route's job.
 */
export async function submitReferral(
  token: string,
  request: { friendMobile: string },
  now: Date = new Date(),
): Promise<ServiceResult<ReferralSubmitResult>> {
  const session = await requireSession(token, now);

  if (session.status === "error") {
    return session;
  }

  const friendMobile = normalizeIndianMobile(request.friendMobile);

  if (friendMobile === null) {
    return {
      status: "error",
      error: serviceError("VALIDATION_ERROR", "Enter a valid Indian mobile number.", 400),
    };
  }

  const me = session.data.customer;

  if (friendMobile === me.mobile) {
    return {
      status: "error",
      error: serviceError("SELF_REFERRAL", "You can't refer your own number.", 400),
    };
  }

  const existing = await findCustomerByMobile(friendMobile);

  if (existing.status === "error") {
    return internalError();
  }

  let friendId = existing.data?.id ?? null;

  if (friendId === null) {
    // The friend is not a customer yet. Creating the row now means their first
    // booking signs in to the same record the referral points at; nothing is
    // sent to them.
    const created = await createCustomer({ fullName: "Referred friend", mobile: friendMobile });

    if (created.status === "error") {
      return internalError();
    }

    friendId = created.data;
  }

  if (friendId === me.id) {
    return {
      status: "error",
      error: serviceError("SELF_REFERRAL", "You can't refer your own number.", 400),
    };
  }

  const inserted = await insertReferral({
    referrerCustomerId: me.id,
    referredCustomerId: friendId,
  });

  if (inserted.status === "error") {
    return internalError();
  }

  await insertAuditLog({
    action: "referral.submitted",
    entityTable: "referrals",
    entityId: friendId,
    actorRole: "customer_session",
    after: { referrerCustomerId: me.id, outcome: inserted.data },
  });

  return { status: "ok", data: { submitted: true } };
}

// ---------------------------------------------------------------------------
// My loyalty page
// ---------------------------------------------------------------------------

export interface MyLoyalty {
  customer: { fullName: string; mobile: string };
  timeZone: string;
  balance: number;
  stamps: number;
  stampsRequired: number;
  lifetimeVisits: number;
  rewardsEarned: number;
  recent: LoyaltyEntry[];
  referral: { invited: number; rewarded: number; joinedByReferral: boolean };
}

/** GET /api/v1/me/loyalty: the signed-in customer's own ledger summary. */
export async function getMyLoyalty(
  token: string,
  now: Date = new Date(),
): Promise<ServiceResult<MyLoyalty>> {
  const session = await requireSession(token, now);

  if (session.status === "error") {
    return session;
  }

  const customer = session.data.customer;
  const [entries, referrals, referred, settings] = await Promise.all([
    listLoyaltyEntries(customer.id, ENTRY_LIMIT),
    countReferralsFor(customer.id),
    findReferralForReferredCustomer(customer.id),
    getBookingSettings(),
  ]);

  if (entries.status === "error" || referrals.status === "error" || referred.status === "error") {
    return internalError();
  }

  const summary = summariseLoyalty(entries.data.map(toDomainEntry));

  return {
    status: "ok",
    data: {
      customer: { fullName: customer.fullName, mobile: customer.mobile },
      timeZone: settings.status === "ok" ? settings.data.timeZone : SETTINGS_DEFAULTS.timeZone,
      balance: summary.balance,
      stamps: summary.stamps,
      stampsRequired: summary.stampsRequired,
      lifetimeVisits: summary.lifetimeVisits,
      rewardsEarned: summary.rewardsEarned,
      recent: summary.recent,
      referral: {
        invited: referrals.data.invited,
        rewarded: referrals.data.rewarded,
        joinedByReferral: referred.data !== null,
      },
    },
  };
}

function toDomainEntry(row: {
  id: string;
  kind: string;
  points: number;
  reason: string | null;
  appointmentId: string | null;
  createdAt: string;
}): LoyaltyEntry {
  return {
    id: row.id,
    kind:
      row.kind === "earn" || row.kind === "redeem" || row.kind === "adjust" || row.kind === "expire"
        ? row.kind
        : "adjust",
    points: row.points,
    reason: row.reason,
    appointmentId: row.appointmentId,
    createdAt: row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Healing sweep
// ---------------------------------------------------------------------------

export interface VisitRewardScanSummary {
  /** Completed visits with no earn entry, before per-row checks. */
  scannedVisits: number;
  earned: number;
  rewards: number;
  /** Open referrals inspected. */
  scannedReferrals: number;
  referralsCredited: number;
  failed: number;
  /** True when a read failed and the sweep was skipped this pass. */
  unavailable?: boolean;
}

/**
 * Repairs what the completion hook may have lost: completed visits without a
 * stamp (including a missing 10th-visit reward) and open referrals whose friend
 * already qualified. Idempotent, so the job runner can call it every minute.
 */
export async function scanVisitRewards(input: {
  now: Date;
  batchSize: number;
}): Promise<ServiceResult<VisitRewardScanSummary>> {
  const summary: VisitRewardScanSummary = {
    scannedVisits: 0,
    earned: 0,
    rewards: 0,
    scannedReferrals: 0,
    referralsCredited: 0,
    failed: 0,
  };

  const visits = await listCompletedAppointmentsMissingLoyalty(
    Math.max(1, Math.min(input.batchSize, 100)),
  );

  if (visits.status === "error") {
    return unavailable();
  }

  summary.scannedVisits = visits.data.length;

  for (const visit of visits.data) {
    const outcome = await recordCompletedVisit(visit.id, input.now);

    if (outcome.earn === "failed") {
      summary.failed += 1;
    } else if (outcome.earn === "inserted" || outcome.earn === "duplicate") {
      summary.earned += 1;
    }

    if (outcome.reward === "issued") {
      summary.rewards += 1;
    }
  }

  const referrals = await listOpenReferrals(Math.max(1, Math.min(input.batchSize, 100)));

  if (referrals.status === "error") {
    return unavailable();
  }

  summary.scannedReferrals = referrals.data.length;

  for (const referral of referrals.data) {
    if (!isUuid(referral.id)) {
      continue;
    }

    const outcome = await creditReferral(referral, input.now);

    if (outcome === "credited") {
      summary.referralsCredited += 1;
    } else if (outcome === "failed") {
      summary.failed += 1;
    }
  }

  return { status: "ok", data: summary };
}

function unavailable(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError(
      "AUTOMATION_UNAVAILABLE",
      "The loyalty scan is unavailable right now.",
      503,
    ),
  };
}

function internalError(): ServiceResult<never> {
  return {
    status: "error",
    error: serviceError("INTERNAL_ERROR", "Something went wrong. Please try again.", 500),
  };
}
