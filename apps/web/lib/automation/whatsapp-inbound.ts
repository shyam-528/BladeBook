import { createHash } from "node:crypto";

/**
 * Inbound WhatsApp parsing and the A11 vocabulary (Phase 7 T1).
 *
 * Pure and deterministic: no clock, no database, no network. The webhook
 * service verifies the signature first, then hands the parsed JSON here.
 *
 * Payload shape checked against the official docs (2026-12-23):
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
 *
 * - Incoming messages: `entry[].changes[].value.messages[]` with `from`,
 *   `id` (the wamid), `timestamp` (epoch seconds), `type` and a per-type object
 *   (`text.body` for text).
 * - Outgoing statuses: `entry[].changes[].value.statuses[]` with `id` (the
 *   wamid of the message we sent), `status`, `timestamp` and `recipient_id`.
 * - Marketing preferences: `entry[].changes[].value.user_preferences[]` with
 *   `category`, `value` ("stop" | "resume") and `detail`.
 * - Meta documents that `from` / `wa_id` can be omitted when a user adopted a
 *   username and the phone number is unavailable. Such a message cannot be
 *   matched to a customer or replied to by phone, so it is ignored (the
 *   business-scoped user id would be a separate integration).
 *
 * Everything unknown or malformed is skipped, never guessed.
 */

export interface InboundWhatsAppMessage {
  /** The provider message id (`wamid...`), the de-duplication key. */
  id: string;
  /** Sender in the provider's digits-only format. */
  from: string;
  /** Epoch seconds from the provider, or null when missing. */
  timestamp: number | null;
  /** Provider message type (`text`, `image`, `interactive`, ...). */
  type: string;
  /** Text body for a text message, otherwise null. */
  text: string | null;
  /** WhatsApp profile name, when the contact block carries it. */
  profileName: string | null;
}

export interface InboundWhatsAppStatus {
  /** The wamid of the message this status belongs to. */
  id: string;
  status: string;
  timestamp: number | null;
  recipientId: string | null;
  /** The provider error code for a failed status, when present. */
  errorCode: string | null;
}

export interface InboundUserPreference {
  /** May be absent when the user adopted a username. */
  waId: string | null;
  category: string;
  /** "stop" or "resume" per the docs. */
  value: string;
  detail: string | null;
  timestamp: number | null;
}

export interface ParsedWhatsAppEvent {
  object: string | null;
  messages: InboundWhatsAppMessage[];
  statuses: InboundWhatsAppStatus[];
  userPreferences: InboundUserPreference[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asTimestamp(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : asString(value);
  const seconds = text === undefined ? Number.NaN : Number(text);

  return Number.isInteger(seconds) && seconds >= 0 ? seconds : null;
}

/** The provider's `errors[0]` code as text, or null. */
function firstErrorCode(value: Record<string, unknown>): string | null {
  const first = asRecord(asArray(value.errors)[0]);
  const code = first?.code;

  if (typeof code === "number" && Number.isFinite(code)) {
    return String(code);
  }

  return asString(code) ?? null;
}

/**
 * Normalises a webhook payload into the events the shop cares about.
 * Returns empty arrays for anything unrecognised.
 */
export function parseWhatsAppEvent(payload: unknown): ParsedWhatsAppEvent {
  const root = asRecord(payload);
  const parsed: ParsedWhatsAppEvent = {
    object: asString(root?.object) ?? null,
    messages: [],
    statuses: [],
    userPreferences: [],
  };

  for (const entryValue of asArray(root?.entry)) {
    const entry = asRecord(entryValue);

    if (entry === null) {
      continue;
    }

    for (const changeValue of asArray(entry.changes)) {
      const change = asRecord(changeValue);
      const value = asRecord(change?.value);

      if (change === null || value === null) {
        continue;
      }

      const field = asString(change.field);
      const contactNames = new Map<string, string>();

      for (const contactValue of asArray(value.contacts)) {
        const contact = asRecord(contactValue);
        const waId = asString(contact?.wa_id);
        const name = asString(asRecord(contact?.profile)?.name);

        if (waId !== undefined && name !== undefined) {
          contactNames.set(waId, name);
        }
      }

      if (field === "messages" || field === undefined) {
        for (const messageValue of asArray(value.messages)) {
          const message = asRecord(messageValue);
          const id = asString(message?.id);
          const from = asString(message?.from);

          if (message === null || id === undefined || from === undefined) {
            continue;
          }

          const type = asString(message.type) ?? "unknown";
          const text = type === "text" ? (asString(asRecord(message.text)?.body) ?? null) : null;

          parsed.messages.push({
            id,
            from,
            timestamp: asTimestamp(message.timestamp),
            type,
            text,
            profileName: contactNames.get(from) ?? null,
          });
        }

        for (const statusValue of asArray(value.statuses)) {
          const status = asRecord(statusValue);
          const id = asString(status?.id);
          const state = asString(status?.status);

          if (status === null || id === undefined || state === undefined) {
            continue;
          }

          parsed.statuses.push({
            id,
            status: state,
            timestamp: asTimestamp(status.timestamp),
            recipientId: asString(status.recipient_id) ?? null,
            errorCode: firstErrorCode(status),
          });
        }
      }

      for (const preferenceValue of asArray(value.user_preferences)) {
        const preference = asRecord(preferenceValue);
        const category = asString(preference?.category);
        const preferenceValueText = asString(preference?.value);

        if (preference === null || category === undefined || preferenceValueText === undefined) {
          continue;
        }

        parsed.userPreferences.push({
          waId: asString(preference.wa_id) ?? null,
          category,
          value: preferenceValueText.toLowerCase(),
          detail: asString(preference.detail) ?? null,
          timestamp: asTimestamp(preference.timestamp),
        });
      }
    }
  }

  return parsed;
}

// ---------------------------------------------------------------------------
// Keywords
// ---------------------------------------------------------------------------

/**
 * Opt-out words that revoke `marketing_messages`.
 *
 * WhatsApp itself offers an "Offers and announcements" stop control
 * (delivered as the `user_preferences` webhook) and does not mandate a
 * specific keyword, so this is the shop's own list. `CANCEL` alone is
 * deliberately NOT one of them: it is the booking-cancel menu item. Hyphens
 * and punctuation are ignored, so "CANCEL-MARKETING" and "cancel marketing!"
 * match.
 */
export const STOP_KEYWORDS = [
  "STOP",
  "UNSUBSCRIBE",
  "CANCEL MARKETING",
  "STOP MARKETING",
  "OPT OUT",
  "OPTOUT",
] as const;

/** Uppercase, punctuation to spaces, collapsed whitespace. */
export function normalizeKeywordText(text: string): string {
  return text
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

export function isStopKeyword(text: string): boolean {
  const normalized = normalizeKeywordText(text);

  return (STOP_KEYWORDS as readonly string[]).includes(normalized);
}

export type BotInput =
  | { kind: "stop" }
  | { kind: "menu" }
  | { kind: "book" }
  | { kind: "manage" }
  | { kind: "prices" }
  | { kind: "hours" }
  | { kind: "human" }
  /** A date expression: "today", "tomorrow" or YYYY-MM-DD. */
  | { kind: "date"; value: string }
  | { kind: "number"; value: number }
  | { kind: "unknown" };

type KeywordCommand = { kind: "menu" | "book" | "manage" | "prices" | "hours" | "human" };

const KEYWORDS: Record<string, KeywordCommand> = {
  MENU: { kind: "menu" },
  START: { kind: "menu" },
  HI: { kind: "menu" },
  HELLO: { kind: "menu" },
  BACK: { kind: "menu" },
  BOOK: { kind: "book" },
  BOOKING: { kind: "book" },
  APPOINTMENT: { kind: "book" },
  CHANGE: { kind: "manage" },
  CANCEL: { kind: "manage" },
  MANAGE: { kind: "manage" },
  RESCHEDULE: { kind: "manage" },
  "MY BOOKINGS": { kind: "manage" },
  PRICE: { kind: "prices" },
  PRICES: { kind: "prices" },
  HOURS: { kind: "hours" },
  TIMING: { kind: "hours" },
  OPEN: { kind: "hours" },
  HELP: { kind: "human" },
  HUMAN: { kind: "human" },
  PERSON: { kind: "human" },
  AGENT: { kind: "human" },
  "TALK TO A PERSON": { kind: "human" },
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^\d{1,3}$/;

/**
 * What a text says, independent of the conversation state. Numbers stay
 * numbers: the state machine decides whether "1" is a menu item or a list
 * selection. A date is recognised before punctuation is stripped.
 */
export function parseBotInput(text: string): BotInput {
  const raw = text.trim();

  if (DATE_KEY.test(raw)) {
    return { kind: "date", value: raw };
  }

  const normalized = normalizeKeywordText(raw);

  if (normalized.length === 0) {
    return { kind: "unknown" };
  }

  if ((STOP_KEYWORDS as readonly string[]).includes(normalized)) {
    return { kind: "stop" };
  }

  if (normalized === "TODAY" || normalized === "TOMORROW") {
    return { kind: "date", value: normalized.toLowerCase() };
  }

  if (NUMBER.test(normalized)) {
    return { kind: "number", value: Number(normalized) };
  }

  return KEYWORDS[normalized] ?? { kind: "unknown" };
}

// ---------------------------------------------------------------------------
// Customer service window and phone identity
// ---------------------------------------------------------------------------

/** The free-form reply window WhatsApp allows after a user message. */
export const SERVICE_WINDOW_HOURS = 24;

/**
 * True while a free-form (service) reply is allowed: within 24 hours of the
 * user's message. Template messages are the only option outside it, and the
 * shop has no approved bot templates, so the bot stays silent instead.
 */
export function isWithinServiceWindow(lastUserMessageAt: Date, now: Date): boolean {
  const elapsed = now.getTime() - lastUserMessageAt.getTime();

  // A future timestamp (clock skew) counts as just received.
  return elapsed < SERVICE_WINDOW_HOURS * 3_600_000;
}

/**
 * Stable pseudonym for a phone number, used as the bot-session key and the
 * rate-limit bucket. The raw number is never stored in either table, so a
 * leaked session row or rate-limit row does not expose a customer's phone.
 * The hash is deterministic (no per-deployment salt) because rows must be
 * found again across requests; the tables are service-role only.
 */
export function whatsappPhoneHash(e164: string): string {
  return createHash("sha256").update(`whatsapp-bot:v1:${e164}`, "utf8").digest("hex");
}
