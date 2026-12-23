/**
 * Channel routing (Phase 5 T2).
 *
 * One typed decision for "which channel actually carries this message",
 * shared by the worker (send time) and future enqueue code. Pure and
 * deterministic: no clock, no database, no environment.
 *
 * ## The rules (docs/SPEC.md §3, §7, §8)
 *
 * - Booking messages default to WhatsApp. A row may request email or SMS, but
 *   the recipient must be valid for that channel: a phone number can never be
 *   emailed and an email address can never be WhatsApped.
 * - Internal owner reports (A14, A16, A22, A24, A25, A26) prefer email when
 *   the row carries an email recipient and email is configured.
 * - SMS is only an essential (utility) fallback and only when an SMS adapter
 *   exists. It is never a marketing channel and never beats WhatsApp. Today no
 *   SMS adapter exists (DLT registration is not set up), so it is never routed.
 * - Marketing is never sent over SMS.
 * - If nothing configured can carry the message, the route is `unavailable`
 *   and the worker dead-letters it with a visible reason instead of guessing.
 *
 * ## Recipient honesty
 *
 * `recipientKind` only recognises a plausible phone number or email. Route
 * never invents or rewrites an address: a mismatch is unavailable, and the
 * adapters re-validate before any provider call.
 */

import type { NotificationChannel } from "@/lib/integrations/notifier";
import type { MessageKind } from "./consent";

export type MessageAudience = "customer" | "owner";
export type RecipientKind = "phone" | "email" | "unknown";

const EMAIL_RECIPIENT = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/;

/** Plausible channel family of a stored recipient. Never validates fully. */
export function recipientKind(recipient: string): RecipientKind {
  const value = recipient.trim();

  if (EMAIL_RECIPIENT.test(value)) {
    return "email";
  }

  const digits = value.replace(/\D/g, "");

  return digits.length >= 10 && digits.length <= 15 ? "phone" : "unknown";
}

/**
 * Automation rules whose messages go to the owner/desk rather than the
 * customer (docs/SPEC.md §7): cash-up, complaint, staff schedule, low stock,
 * weekly report, system watch and the A11 bot handoff. Prefix matching keeps
 * it stable when a rule code gains a suffix (for example
 * `a25_weekly_report`).
 *
 * `a4_barber_` is the barber/desk copy of the A4 change notice: it is an
 * operational message, not a customer message, so it needs no customer
 * consent. The customer copy (`a4_booking_change`) stays customer audience.
 *
 * A rule that messages both (A7 late alert, A10 absence) has one entry per
 * message: the customer copy stays "customer" (consent applies) and the
 * desk/owner copy is "owner" (`a7_late_desk_`, `a10_barber_absence_owner`).
 * The row's recipient and requested channel still decide the route.
 */
const OWNER_RULE_PREFIXES = [
  "a4_barber_",
  "a7_late_desk_",
  "a10_barber_absence_owner",
  "a11_whatsapp_bot_handoff",
  "a14_",
  "a16_",
  "a22_",
  "a24_",
  "a25_",
  "a26_",
] as const;

/** Owner or customer audience for a rule code; unknown rules are customer. */
export function messageAudience(ruleCode: string | null): MessageAudience {
  if (ruleCode === null) {
    return "customer";
  }

  return OWNER_RULE_PREFIXES.some((prefix) => ruleCode.startsWith(prefix))
    ? "owner"
    : "customer";
}

export type ChannelUnavailableReason = "recipient_invalid" | "channel_not_configured";

export interface ChannelRouteInput {
  /** The channel stored on the outbox row (the enqueue decision). */
  requested: NotificationChannel;
  /** The channel the template declares, when it differs. */
  templateChannel?: NotificationChannel | null;
  /** Channels with a working adapter in this environment. */
  configured: readonly NotificationChannel[];
  recipient: string;
  audience: MessageAudience;
  kind: MessageKind;
}

export type ChannelRoute =
  | { status: "routed"; channel: NotificationChannel; preferred: boolean }
  | { status: "unavailable"; reason: ChannelUnavailableReason };

function compatible(channel: NotificationChannel, recipient: RecipientKind): boolean {
  return channel === "email" ? recipient === "email" : recipient === "phone";
}

/**
 * The single channel decision before a send.
 *
 * Preference order: email for owner reports with an email recipient, the
 * requested channel, the template channel, WhatsApp, then SMS (utility only).
 * Incompatible channels are dropped first, then unconfigured ones.
 */
export function routeMessageChannel(input: ChannelRouteInput): ChannelRoute {
  const recipient = recipientKind(input.recipient);

  if (recipient === "unknown") {
    return { status: "unavailable", reason: "recipient_invalid" };
  }

  const preferences: NotificationChannel[] = [];
  const add = (channel: NotificationChannel | null | undefined) => {
    if (
      channel !== null &&
      channel !== undefined &&
      compatible(channel, recipient) &&
      !preferences.includes(channel)
    ) {
      preferences.push(channel);
    }
  };

  if (input.audience === "owner" && recipient === "email") {
    add("email");
  }

  // A requested SMS is a fallback request, not a primary channel: it is added
  // last below so WhatsApp still wins when it is configured.
  if (input.requested !== "sms") {
    add(input.requested);
  }

  if (input.templateChannel !== "sms") {
    add(input.templateChannel);
  }

  add(recipient === "email" ? "email" : "whatsapp");

  if (input.kind === "utility") {
    add("sms");
  }

  const configured = new Set(input.configured);
  const channel = preferences.find((candidate) => configured.has(candidate));

  if (channel === undefined) {
    return { status: "unavailable", reason: "channel_not_configured" };
  }

  return { status: "routed", channel, preferred: channel === input.requested };
}
