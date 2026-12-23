import {
  messageKeyPrefixes,
  messageKeys,
} from "@/lib/automation/keys";
import {
  MAX_FEEDBACK_COMMENT_LENGTH,
  REBOOKING_NUDGE_AFTER_DAYS,
  RETENTION_BATCH_SIZE,
  THANK_YOU_DELAY_MINUTES,
  WIN_BACK_AFTER_DAYS,
  WIN_BACK_LOOKBACK_DAYS,
  WIN_BACK_OFFER_DAYS_DEFAULT,
  isFestivalToday,
  parseFestivalGreeting,
  parseMessageUrl,
  parsePositiveDays,
  parseSettingText,
  thankYouWindow,
  winBackExpiryDate,
  type FestivalGreetingConfig,
} from "@/lib/automation/retention";
import { AUTOMATION_RULE } from "@/lib/automation/rules";
import { listCustomerRecipients, listDeskContacts } from "@/lib/data/automation";
import { findCouponByCode, type CouponRecord } from "@/lib/data/coupons";
import {
  enqueueNotification,
  findAutomationRuleByCode,
  type MessageChannel,
} from "@/lib/data/outbox";
import {
  listFestivalCandidates,
  listRetentionCandidates,
  listThankYouCandidates,
  readRetentionSettingValues,
  storeFeedbackTokenHash,
} from "@/lib/data/retention";
import { formatDateKeyLong, localDateKey } from "@/lib/datetime";
import { absoluteUrl } from "@/lib/seo";
import {
  recordAutomationEnqueueFailure,
  resolveRuleMessage,
  shopTimeZone,
  type AutomationEnqueueOutcome,
} from "./automation-message";
import { createFeedbackToken, hashFeedbackToken } from "./feedback-token";

/**
 * Retention and marketing automations A15, A16, A17, A18 and A19
 * (Phase 7 T3, docs/SPEC.md §7).
 *
 * ## Trigger and timing
 *
 * - A15: 2 h after a visit completes, one message per visit. The scan window
 *   is `[now - 2 h - 24 h, now - 2 h]`, so scheduler downtime does not lose it
 *   but a week-old visit is not asked as if fresh. The delay follows the
 *   rule's editable timing.
 * - A17: 21 days after the customer's last visit, with nothing upcoming.
 * - A18: 60 days after the last visit. A17 and A18 split the timeline at 60
 *   days, so a customer never gets both for the same visit.
 * - A19: on the owner-configured festival date, for opted-in customers.
 * - A16: on a low private rating (<= 3), from the feedback submit path.
 *
 * ## Gates
 *
 * Every customer-facing row here is enqueued with `messageKind: "marketing"`.
 * The worker therefore applies the separate marketing opt-in (a STOP revokes
 * it), quiet hours 9 PM - 9 AM and the 2-per-shop-month cap just before
 * sending, and re-checks the rule switch. A19 additionally only selects
 * customers with a granted marketing consent, so an opted-out customer never
 * even gets a row. A16 is an owner/desk operational alert (utility).
 *
 * ## Idempotency
 *
 * Each message has a unique key (lib/automation/keys.ts), and the SQL
 * candidate queries anti-join the outbox on it, so a repeated pass is a
 * duplicate, never a second message. `now` is an input throughout, so the
 * boundaries are testable with a fake clock.
 */

export interface RetentionRuleSummary {
  ruleCode: string;
  /** False when the rule is missing or the owner switched it off. */
  enabled: boolean;
  /** Candidates in the window, before per-row checks. */
  due: number;
  enqueued: number;
  duplicates: number;
  skipped: number;
  failed: number;
  /**
   * A19 only: the owner has configured a festival (date and name). False means
   * nothing can be sent - OWNER INPUT NEEDED, never a guessed festival.
   */
  configured?: boolean;
}

export interface RetentionScanSummary {
  thankYou: RetentionRuleSummary;
  rebooking: RetentionRuleSummary;
  winBack: RetentionRuleSummary;
  festival: RetentionRuleSummary;
}

export const RETENTION_SETTING_KEYS = [
  "google_review_url",
  "win_back_coupon_code",
  "win_back_offer_days",
  "festival_greeting",
] as const;

export interface RetentionConfig {
  googleReviewUrl: string | null;
  winBackCouponCode: string;
  winBackOfferDays: number;
  festival: FestivalGreetingConfig;
}

function summary(ruleCode: string): RetentionRuleSummary {
  return {
    ruleCode,
    enabled: false,
    due: 0,
    enqueued: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
  };
}

function countOutcome(target: RetentionRuleSummary, outcome: AutomationEnqueueOutcome): void {
  switch (outcome) {
    case "enqueued":
      target.enqueued += 1;
      break;
    case "duplicate":
      target.duplicates += 1;
      break;
    case "skipped":
      target.skipped += 1;
      break;
    default:
      target.failed += 1;
      break;
  }
}

async function enqueueOrFail(
  input: Parameters<typeof enqueueNotification>[0],
): Promise<AutomationEnqueueOutcome> {
  try {
    const result = await enqueueNotification(input);

    if (result.status === "error") {
      return "failed";
    }

    return result.data.inserted ? "enqueued" : "duplicate";
  } catch {
    return "failed";
  }
}

/** The owner-configured values, or null when the settings read failed. */
export async function loadRetentionConfig(): Promise<RetentionConfig | null> {
  const rows = await readRetentionSettingValues(RETENTION_SETTING_KEYS);

  if (rows.status === "error") {
    return null;
  }

  const festival = parseFestivalGreeting(rows.data.get("festival_greeting"));

  return {
    googleReviewUrl: parseMessageUrl(rows.data.get("google_review_url")),
    winBackCouponCode: parseSettingText(rows.data.get("win_back_coupon_code"), 40),
    winBackOfferDays: parsePositiveDays(
      rows.data.get("win_back_offer_days"),
      WIN_BACK_OFFER_DAYS_DEFAULT,
    ),
    festival,
  };
}

/** The one-tap rebook link: the previous service when known, else the flow. */
export function rebookUrl(serviceSlug: string | null): string {
  const slug = serviceSlug?.trim() ?? "";

  return slug.length === 0
    ? absoluteUrl("/book")
    : absoluteUrl(`/book?service=${encodeURIComponent(slug)}`);
}

// ---------------------------------------------------------------------------
// A15: thank you and review
// ---------------------------------------------------------------------------

/**
 * A15: 2 h after completion. The private feedback link is generated here (a
 * random token, only its digest stored on the appointment) and the Google
 * review line uses the one owner-configured link for every customer - never
 * filtered by what they rated, and no reward is offered for a review.
 */
export async function scanThankYouReviews(input: {
  now: Date;
  batchSize: number;
  config: RetentionConfig;
}): Promise<RetentionRuleSummary> {
  const result = summary(AUTOMATION_RULE.thankYouReview);
  const rule = await findAutomationRuleByCode(AUTOMATION_RULE.thankYouReview);

  if (rule.status === "error") {
    result.failed += 1;
    return result;
  }

  if (rule.data === null || !rule.data.isEnabled) {
    return result;
  }

  result.enabled = true;

  const delay = Math.abs(rule.data.timingOffsetMinutes ?? THANK_YOU_DELAY_MINUTES);
  const window = thankYouWindow(input.now, delay);
  const candidates = await listThankYouCandidates({
    fromIso: window.fromIso,
    toIso: window.toIso,
    limit: input.batchSize,
  });

  if (candidates.status === "error") {
    result.failed += 1;
    return result;
  }

  result.due = candidates.data.length;

  if (candidates.data.length === 0) {
    return result;
  }

  const customerIds = [...new Set(candidates.data.map((row) => row.customerId))];
  const [recipients, message] = await Promise.all([
    listCustomerRecipients(customerIds),
    resolveRuleMessage(AUTOMATION_RULE.thankYouReview, AUTOMATION_RULE.thankYouReview),
  ]);

  if (recipients.status === "error" || message.status === "error") {
    result.failed += 1;
    return result;
  }

  const recipientById = new Map(recipients.data.map((row) => [row.id, row]));
  const googleReviewLine =
    input.config.googleReviewUrl === null
      ? ""
      : `Leave a Google review too: ${input.config.googleReviewUrl}`;

  for (const candidate of candidates.data) {
    const recipient = recipientById.get(candidate.customerId);

    if (recipient === undefined || recipient.mobile.trim().length === 0) {
      result.skipped += 1;
      continue;
    }

    const token = createFeedbackToken();
    const stored = await storeFeedbackTokenHash(candidate.id, hashFeedbackToken(token));

    if (stored.status === "error") {
      result.failed += 1;
      continue;
    }

    if (!stored.data) {
      // A token already exists for this visit. Either its message is queued or
      // a previous pass lost it; without the raw token a new link cannot be
      // built, so nothing is sent rather than a broken link.
      result.skipped += 1;
      continue;
    }

    const outcome = await enqueueOrFail({
      dedupeKey: messageKeys.thankYouReview(candidate.id),
      customerId: candidate.customerId,
      appointmentId: candidate.id,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: recipient.mobile,
      payload: {
        feedback_url: absoluteUrl(`/feedback/${token}`),
        google_review_line: googleReviewLine,
      },
      scheduledAt: input.now.toISOString(),
      messageKind: "marketing",
    });

    countOutcome(result, outcome);
  }

  return result;
}

// ---------------------------------------------------------------------------
// A17: rebooking nudge
// ---------------------------------------------------------------------------

/** A17: 21 days after the last visit, nothing booked, one-tap rebook link. */
export async function scanRebookingNudges(input: {
  now: Date;
  batchSize: number;
}): Promise<RetentionRuleSummary> {
  const result = summary(AUTOMATION_RULE.rebookingNudge);
  const rule = await findAutomationRuleByCode(AUTOMATION_RULE.rebookingNudge);

  if (rule.status === "error") {
    result.failed += 1;
    return result;
  }

  if (rule.data === null || !rule.data.isEnabled) {
    return result;
  }

  result.enabled = true;

  const candidates = await listRetentionCandidates({
    rulePrefix: messageKeyPrefixes.rebookingNudge,
    minDays: REBOOKING_NUDGE_AFTER_DAYS,
    // A18 owns the timeline from 60 days; the boundary is exclusive here.
    maxDays: WIN_BACK_AFTER_DAYS,
    nowIso: input.now.toISOString(),
    limit: input.batchSize,
  });

  if (candidates.status === "error") {
    result.failed += 1;
    return result;
  }

  result.due = candidates.data.length;

  if (candidates.data.length === 0) {
    return result;
  }

  const [recipients, message] = await Promise.all([
    listCustomerRecipients(candidates.data.map((row) => row.customerId)),
    resolveRuleMessage(AUTOMATION_RULE.rebookingNudge, AUTOMATION_RULE.rebookingNudge),
  ]);

  if (recipients.status === "error" || message.status === "error") {
    result.failed += 1;
    return result;
  }

  const recipientById = new Map(recipients.data.map((row) => [row.id, row]));

  for (const candidate of candidates.data) {
    const recipient = recipientById.get(candidate.customerId);

    if (recipient === undefined || recipient.mobile.trim().length === 0) {
      result.skipped += 1;
      continue;
    }

    const outcome = await enqueueOrFail({
      dedupeKey: messageKeys.rebookingNudge(candidate.customerId, candidate.lastAppointmentId),
      customerId: candidate.customerId,
      appointmentId: candidate.lastAppointmentId,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: recipient.mobile,
      payload: {
        staff_name: candidate.staffName ?? "our team",
        rebook_url: rebookUrl(candidate.serviceSlug),
      },
      scheduledAt: input.now.toISOString(),
      messageKind: "marketing",
    });

    countOutcome(result, outcome);
  }

  return result;
}

// ---------------------------------------------------------------------------
// A18: win-back
// ---------------------------------------------------------------------------

/** A coupon that may be offered now: active, inside its date window. */
export function usableCoupon(coupon: CouponRecord | null, now: Date): CouponRecord | null {
  if (coupon === null || !coupon.isActive) {
    return null;
  }

  const nowMs = now.getTime();
  const fromMs = coupon.validFrom === null ? null : Date.parse(coupon.validFrom);
  const untilMs = coupon.validUntil === null ? null : Date.parse(coupon.validUntil);

  if (fromMs !== null && Number.isFinite(fromMs) && nowMs < fromMs) {
    return null;
  }

  if (untilMs !== null && Number.isFinite(untilMs) && nowMs > untilMs) {
    return null;
  }

  return coupon;
}

/**
 * A18: 60 days inactive, an offer with an expiry date. The coupon is the
 * owner-configured one (`win_back_coupon_code`); with no coupon the message is
 * still a real win-back invitation with an expiry date, never an invented
 * discount.
 */
export async function scanWinBacks(input: {
  now: Date;
  batchSize: number;
  config: RetentionConfig;
}): Promise<RetentionRuleSummary> {
  const result = summary(AUTOMATION_RULE.winBack);
  const rule = await findAutomationRuleByCode(AUTOMATION_RULE.winBack);

  if (rule.status === "error") {
    result.failed += 1;
    return result;
  }

  if (rule.data === null || !rule.data.isEnabled) {
    return result;
  }

  result.enabled = true;

  const timeZone = await shopTimeZone();
  let coupon: CouponRecord | null = null;

  if (input.config.winBackCouponCode.length > 0) {
    const found = await findCouponByCode(input.config.winBackCouponCode.toUpperCase());
    coupon = found.status === "ok" ? usableCoupon(found.data, input.now) : null;
  }
  const expiryDate = winBackExpiryDate({
    couponValidUntil: coupon?.validUntil ?? null,
    now: input.now,
    days: input.config.winBackOfferDays,
    timeZone,
  });
  const offerLine =
    coupon === null
      ? `Book again by ${formatDateKeyLong(expiryDate)} and we will keep a chair ready.`
      : `Use code ${coupon.code} by ${formatDateKeyLong(expiryDate)}.`;

  const candidates = await listRetentionCandidates({
    rulePrefix: messageKeyPrefixes.winBack,
    minDays: WIN_BACK_AFTER_DAYS,
    maxDays: WIN_BACK_LOOKBACK_DAYS,
    nowIso: input.now.toISOString(),
    limit: input.batchSize,
  });

  if (candidates.status === "error") {
    result.failed += 1;
    return result;
  }

  result.due = candidates.data.length;

  if (candidates.data.length === 0) {
    return result;
  }

  const [recipients, message] = await Promise.all([
    listCustomerRecipients(candidates.data.map((row) => row.customerId)),
    resolveRuleMessage(AUTOMATION_RULE.winBack, AUTOMATION_RULE.winBack),
  ]);

  if (recipients.status === "error" || message.status === "error") {
    result.failed += 1;
    return result;
  }

  const recipientById = new Map(recipients.data.map((row) => [row.id, row]));

  for (const candidate of candidates.data) {
    const recipient = recipientById.get(candidate.customerId);

    if (recipient === undefined || recipient.mobile.trim().length === 0) {
      result.skipped += 1;
      continue;
    }

    const outcome = await enqueueOrFail({
      dedupeKey: messageKeys.winBack(candidate.customerId, candidate.lastAppointmentId),
      customerId: candidate.customerId,
      appointmentId: candidate.lastAppointmentId,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: recipient.mobile,
      payload: {
        offer_line: offerLine,
        rebook_url: rebookUrl(candidate.serviceSlug),
      },
      scheduledAt: input.now.toISOString(),
      messageKind: "marketing",
    });

    countOutcome(result, outcome);
  }

  return result;
}

// ---------------------------------------------------------------------------
// A19: festival greeting
// ---------------------------------------------------------------------------

/**
 * A19: on the configured festival date, a greeting (and coupon when a valid
 * one is configured) to customers who granted marketing consent. Nothing is
 * sent when no festival is configured - OWNER INPUT NEEDED is reported instead
 * of guessing a date or a discount.
 */
export async function scanFestivalGreetings(input: {
  now: Date;
  batchSize: number;
  config: RetentionConfig;
}): Promise<RetentionRuleSummary> {
  const result = summary(AUTOMATION_RULE.festivalGreeting);
  const rule = await findAutomationRuleByCode(AUTOMATION_RULE.festivalGreeting);

  if (rule.status === "error") {
    result.failed += 1;
    return result;
  }

  if (rule.data === null || !rule.data.isEnabled) {
    return result;
  }

  result.enabled = true;

  const festival = input.config.festival;
  const timeZone = await shopTimeZone();
  result.configured = festival.date.length > 0 && festival.name.length > 0;

  if (!result.configured || !isFestivalToday(festival.date, input.now, timeZone)) {
    return result;
  }

  let couponLine = "";

  if (festival.couponCode.length > 0) {
    const found = await findCouponByCode(festival.couponCode.toUpperCase());
    const coupon = found.status === "ok" ? usableCoupon(found.data, input.now) : null;

    if (coupon !== null) {
      const until =
        coupon.validUntil === null
          ? ""
          : ` by ${formatDateKeyLong(localDateKey(coupon.validUntil, timeZone))}`;
      couponLine = `A gift for you: use code ${coupon.code}${until}.`;
    }
  }

  const candidates = await listFestivalCandidates({
    dedupePrefix: `${messageKeyPrefixes.festivalGreeting}:${festival.date}`,
    limit: input.batchSize,
  });

  if (candidates.status === "error") {
    result.failed += 1;
    return result;
  }

  result.due = candidates.data.length;

  if (candidates.data.length === 0) {
    return result;
  }

  const message = await resolveRuleMessage(
    AUTOMATION_RULE.festivalGreeting,
    AUTOMATION_RULE.festivalGreeting,
  );

  if (message.status === "error") {
    result.failed += 1;
    return result;
  }

  for (const candidate of candidates.data) {
    if (candidate.mobile.trim().length === 0) {
      result.skipped += 1;
      continue;
    }

    const outcome = await enqueueOrFail({
      dedupeKey: messageKeys.festivalGreeting(festival.date, candidate.customerId),
      customerId: candidate.customerId,
      templateId: message.data.templateId,
      channel: message.data.channel,
      recipient: candidate.mobile,
      payload: {
        festival_name: festival.name,
        coupon_line: couponLine,
      },
      scheduledAt: input.now.toISOString(),
      messageKind: "marketing",
    });

    countOutcome(result, outcome);
  }

  return result;
}

// ---------------------------------------------------------------------------
// A16: complaint alert
// ---------------------------------------------------------------------------

function contactRoute(contact: {
  mobile: string | null;
  email: string | null;
}): { recipient: string; channel: MessageChannel } | null {
  const mobile = contact.mobile?.trim() ?? "";

  if (mobile.length > 0) {
    return { recipient: mobile, channel: "whatsapp" };
  }

  const email = contact.email?.trim() ?? "";

  return email.length > 0 ? { recipient: email, channel: "email" } : null;
}

/**
 * A16: alert the owner/desk that a private rating was low, so they can follow
 * up. No customer mobile or email is included - the owner needs to know who
 * (name) and why (rating, comment), not more personal data. One message per
 * desk contact, keyed on the feedback row, so a resubmit never re-alerts.
 */
export async function enqueueComplaintAlerts(input: {
  feedbackId: string;
  appointmentId: string;
  customerName: string;
  rating: number;
  comment: string | null;
  now: Date;
}): Promise<AutomationEnqueueOutcome[]> {
  const rule = await findAutomationRuleByCode(AUTOMATION_RULE.complaintAlert);

  if (rule.status === "error") {
    return ["failed"];
  }

  if (rule.data === null || !rule.data.isEnabled) {
    return ["skipped"];
  }

  const [contacts, message] = await Promise.all([
    listDeskContacts(),
    resolveRuleMessage(AUTOMATION_RULE.complaintAlert, AUTOMATION_RULE.complaintAlert),
  ]);

  if (contacts.status === "error" || message.status === "error") {
    await recordAutomationEnqueueFailure({
      entityTable: "feedback",
      entityId: input.feedbackId,
      appointmentId: input.appointmentId,
      ruleCode: AUTOMATION_RULE.complaintAlert,
      errorCode: "prerequisite_failed",
    });

    return ["failed"];
  }

  const commentLine =
    input.comment === null || input.comment.length === 0
      ? "No comment left."
      : `They wrote: "${input.comment.slice(0, MAX_FEEDBACK_COMMENT_LENGTH)}"`;
  const outcomes: AutomationEnqueueOutcome[] = [];

  for (const contact of contacts.data) {
    const route = contactRoute(contact);

    if (route === null) {
      outcomes.push("skipped");
      continue;
    }

    const outcome = await enqueueOrFail({
      dedupeKey: messageKeys.complaintAlert(input.feedbackId, contact.id),
      customerId: null,
      appointmentId: input.appointmentId,
      templateId: message.data.templateId,
      channel: route.channel,
      recipient: route.recipient,
      payload: {
        rating: String(input.rating),
        customer_name: input.customerName,
        comment_line: commentLine,
      },
      scheduledAt: input.now.toISOString(),
      messageKind: "utility",
    });

    if (outcome === "failed") {
      await recordAutomationEnqueueFailure({
        entityTable: "feedback",
        entityId: input.feedbackId,
        appointmentId: input.appointmentId,
        ruleCode: AUTOMATION_RULE.complaintAlert,
        dedupeKey: messageKeys.complaintAlert(input.feedbackId, contact.id),
        recipientKind: "owner",
        errorCode: "enqueue_failed",
      });
    }

    outcomes.push(outcome);
  }

  return outcomes;
}

// ---------------------------------------------------------------------------
// One scan pass
// ---------------------------------------------------------------------------

/** Every retention summary at zero, with the rules switched off. */
export function emptyRetentionSummary(): RetentionScanSummary {
  return {
    thankYou: summary(AUTOMATION_RULE.thankYouReview),
    rebooking: summary(AUTOMATION_RULE.rebookingNudge),
    winBack: summary(AUTOMATION_RULE.winBack),
    festival: summary(AUTOMATION_RULE.festivalGreeting),
  };
}

/**
 * Runs the four scan-driven retention automations. A settings read failure
 * skips the config-dependent three (counted as failed) but never the rebooking
 * nudge, and each rule degrades on its own so one failure does not stop the
 * others or the outbox drain.
 */
export async function scanRetentionAutomations(input: {
  now: Date;
  batchSize?: number;
}): Promise<RetentionScanSummary> {
  const batchSize = Math.max(1, Math.min(input.batchSize ?? RETENTION_BATCH_SIZE, 100));
  const config = await loadRetentionConfig();

  if (config === null) {
    const result = emptyRetentionSummary();
    result.thankYou.failed += 1;
    result.winBack.failed += 1;
    result.festival.failed += 1;
    result.rebooking = await scanRebookingNudges({ now: input.now, batchSize });

    return result;
  }

  const [thankYou, rebooking, winBack, festival] = await Promise.all([
    scanThankYouReviews({ now: input.now, batchSize, config }),
    scanRebookingNudges({ now: input.now, batchSize }),
    scanWinBacks({ now: input.now, batchSize, config }),
    scanFestivalGreetings({ now: input.now, batchSize, config }),
  ]);

  return { thankYou, rebooking, winBack, festival };
}
