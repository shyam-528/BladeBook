import { describeTimingOffset, splitOffset, type OffsetUnit } from "@/lib/admin/automations";
import { formatDateInZone, formatTimeInZone } from "@/lib/datetime";
import { t } from "@/lib/messages";

/**
 * Catalogue-backed labels shared by the Automations server and client
 * components. No data access: raw database values are mapped to text here so
 * colour or a raw enum is never the only thing the owner reads.
 */

export function channelLabel(channel: string | null | undefined): string {
  switch (channel) {
    case "whatsapp":
      return t("admin.automations.log.channels.whatsapp");
    case "sms":
      return t("admin.automations.log.channels.sms");
    case "email":
      return t("admin.automations.log.channels.email");
    default:
      return t("admin.automations.log.channels.other");
  }
}

/** Delivery-event and outbox statuses; an unknown value is shown verbatim, not guessed. */
export function statusLabel(status: string): string {
  switch (status) {
    case "sent":
      return t("admin.automations.log.statuses.sent");
    case "failed":
      return t("admin.automations.log.statuses.failed");
    case "skipped":
      return t("admin.automations.log.statuses.skipped");
    case "unknown":
      return t("admin.automations.log.statuses.unknown");
    case "pending":
      return t("admin.automations.log.statuses.pending");
    case "processing":
      return t("admin.automations.log.statuses.processing");
    case "cancelled":
      return t("admin.automations.log.statuses.cancelled");
    default:
      return status;
  }
}

function unitLabel(unit: OffsetUnit): string {
  switch (unit) {
    case "days":
      return t("admin.automations.list.unitDays");
    case "hours":
      return t("admin.automations.list.unitHours");
    default:
      return t("admin.automations.list.unitMinutes");
  }
}

/** "24 h before", "10 min after" or "Runs on its event". */
export function timingLabel(offset: number | null): string {
  const described = describeTimingOffset(offset);

  if (described.kind === "event") {
    return t("admin.automations.list.timingOnEvent");
  }

  const { value, unit } = splitOffset(described.minutes);
  const text = `${value} ${unitLabel(unit)}`;

  return t(
    described.kind === "before"
      ? "admin.automations.list.timingBefore"
      : "admin.automations.list.timingAfter",
    { offset: text },
  );
}

/** "Wed 09 Dec · 10:30 AM" in the shop zone. */
export function logTime(instant: string, timeZone: string): string {
  return `${formatDateInZone(instant, timeZone)} · ${formatTimeInZone(instant, timeZone)}`;
}

export interface ActivityLike {
  status: string;
  channel: string | null;
  errorCode: string | null;
  occurredAt: string;
}

/**
 * One line for a rule's latest delivery event: status, time, then the channel
 * and a short reason when the server recorded them.
 */
export function activityLabel(activity: ActivityLike, timeZone: string): string {
  const time = logTime(activity.occurredAt, timeZone);
  const status = (() => {
    switch (activity.status) {
      case "sent":
        return t("admin.automations.list.activitySent", { time });
      case "failed":
        return t("admin.automations.list.activityFailed", { time });
      case "skipped":
        return t("admin.automations.list.activitySkipped", { time });
      default:
        return t("admin.automations.list.activityUnknown", { time });
    }
  })();

  const channel = activity.channel === null ? null : channelLabel(activity.channel);
  const reason = activity.errorCode;

  if (channel !== null && reason !== null) {
    return t("admin.automations.list.activityWithChannelAndReason", {
      status,
      channel,
      reason,
    });
  }

  if (channel !== null) {
    return t("admin.automations.list.activityWithChannel", { status, channel });
  }

  if (reason !== null) {
    return t("admin.automations.list.activityWithReason", { status, reason });
  }

  return status;
}
