import { parseBotInput, whatsappPhoneHash, type BotInput } from "@/lib/automation/whatsapp-inbound";
import {
  bookingUnavailableMessage,
  catalogueUnavailableMessage,
  datePromptMessage,
  handoffSentMessage,
  handoffUnavailableMessage,
  holdCreatedMessage,
  hoursMessage,
  invalidChoiceMessage,
  menuMessage,
  noSlotsMessage,
  noUpcomingMessage,
  pricesMessage,
  serviceListMessage,
  slotTakenMessage,
  slotsMessage,
  stopConfirmedMessage,
  upcomingBookingsMessage,
  type ServiceLine,
  type SlotLine,
} from "@/lib/automation/whatsapp-messages";
import { listDeskContacts } from "@/lib/data/automation";
import {
  findCustomerByMobile,
  getBookingSettings,
  listUpcomingAppointments,
  listWorkingHours,
} from "@/lib/data/booking";
import { getPublishedServices } from "@/lib/data/catalogue";
import { enqueueNotification, findAutomationRuleByCode } from "@/lib/data/outbox";
import { findBotSession, saveBotSession, type BotSessionState } from "@/lib/data/whatsapp-bot";
import { addDays, formatDateInZone, todayKey } from "@/lib/datetime";
import { DEFAULT_TIME_ZONE } from "@/lib/domain/slots";
import type { NotifierSendResult } from "@/lib/integrations/notifier";
import { siteUrl } from "@/lib/seo";
import { revokeMarketingConsent } from "@/lib/server/marketing-opt-out";
import { checkWhatsAppInboundLimit } from "@/lib/server/rate-limit";
import { shop } from "@/lib/shop";
import { getAvailability } from "@/lib/server/availability";
import { createHold } from "@/lib/server/holds";
import { isLocalDate, normalizeIndianMobile } from "@/lib/server/validation";

/**
 * A11 WhatsApp booking bot and STOP handling (Phase 7 T1).
 *
 * ## Scope (docs/SPEC.md §7 A11)
 *
 * Shop tasks only: book, change/cancel, prices, hours, talk to a person. It is
 * deterministic - no LLM, no general questions. Anything else is handed to a
 * human through the outbox, and the customer is told so.
 *
 * ## Session
 *
 * One row per phone hash in `whatsapp_bot_sessions` (migration
 * `20261223100000_whatsapp_inbound_bot.sql`): state, JSON context (offered
 * services and slots), last inbound time and expiry. Thirty idle minutes
 * start over at the menu. The raw phone number is never stored.
 *
 * ## Replies and the 24-hour window
 *
 * Replies are free-form WhatsApp text, which WhatsApp only allows within 24
 * hours of the customer's last message (customer service window, official
 * docs checked 2026-12-23). The webhook decides `canReply` from the inbound
 * message timestamp. Outside the window the bot stays silent: the shop has no
 * approved bot templates, and inventing template names would fail at the
 * provider. STOP still revokes consent outside the window - only the
 * confirmation is skipped.
 *
 * ## Rate limit
 *
 * Ten bot messages per phone per minute (lib/server/rate-limit.ts). STOP is
 * handled before the limit so an opt-out is never throttled.
 *
 * `now` is always an input, so tests use a fake clock.
 */

export const BOT_SESSION_TTL_MINUTES = 30;
/** Slots listed in one message; the customer can ask for another day. */
export const MAX_SLOTS_SHOWN = 10;
/** The owner/desk handoff rule and template seeded with the bot migration. */
export const HANDOFF_RULE_CODE = "a11_whatsapp_bot_handoff";
export const HANDOFF_SUMMARY_MAX = 300;

export type BotReply = (text: string) => Promise<NotifierSendResult>;

export interface InboundTextInput {
  /** Sender in the provider's digits-only format. */
  phone: string;
  messageId: string;
  text: string | null;
  messageType: string;
  profileName?: string | null;
  /** The provider timestamp of this message. */
  receivedAt: Date;
  now: Date;
  /** False when the message is older than the 24-hour service window. */
  canReply: boolean;
}

export type InboundTextOutcome =
  | { status: "replied" }
  /** Decision taken, but the reply could not be delivered. Never retried: a
   * retry could send the same reply twice. */
  | { status: "handled"; replyFailed: boolean }
  | { status: "ignored"; reason: string }
  | { status: "retry"; reason: string };

type Decision =
  | {
      kind: "ok";
      state: BotSessionState;
      context: Record<string, unknown>;
      replies: string[];
      customerId?: string | null;
    }
  | { kind: "retry"; reason: string };

const MENU_NUMBERS: Record<number, BotInput> = {
  1: { kind: "book" },
  2: { kind: "manage" },
  3: { kind: "prices" },
  4: { kind: "hours" },
  5: { kind: "human" },
};

const UPCOMING_STATUSES = new Set(["held", "confirmed", "checked_in"]);
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/**
 * Handles one inbound text message: STOP first (never throttled), then the
 * state machine within the service window.
 */
export async function handleInboundWhatsAppText(
  input: InboundTextInput,
  reply: BotReply,
): Promise<InboundTextOutcome> {
  const mobile = normalizeIndianMobile(input.phone);

  if (mobile === null) {
    // The shop only serves Indian numbers; replying to an arbitrary country
    // code would be messaging someone we cannot identify.
    return { status: "ignored", reason: "unsupported_sender" };
  }

  const command = parseBotInput(input.text ?? "");

  if (command.kind === "stop") {
    return handleStop(mobile, input, reply);
  }

  if (!input.canReply) {
    return { status: "ignored", reason: "outside_service_window" };
  }

  const phoneHash = whatsappPhoneHash(mobile);
  const limit = await checkWhatsAppInboundLimit(phoneHash, input.now);

  if (limit.status === "error") {
    return limit.error.code === "RATE_LIMITED"
      ? { status: "ignored", reason: "rate_limited" }
      : { status: "retry", reason: "rate_limit_unavailable" };
  }

  const read = await findBotSession(phoneHash);

  if (read.status === "error") {
    return { status: "retry", reason: "session_unavailable" };
  }

  const stored = read.data;
  const active = stored !== null && Date.parse(stored.expiresAt) > input.now.getTime();
  const state: BotSessionState = active ? stored.state : "menu";
  const context: Record<string, unknown> = active ? stored.context : {};

  const settings = await getBookingSettings();
  const timeZone = settings.status === "ok" ? settings.data.timeZone : DEFAULT_TIME_ZONE;

  const decision = await decide({
    command,
    text: input.text,
    messageType: input.messageType,
    profileName: input.profileName ?? null,
    messageId: input.messageId,
    mobile,
    now: input.now,
    timeZone,
    state,
    context,
  });

  if (decision.kind === "retry") {
    return { status: "retry", reason: decision.reason };
  }

  const saved = await saveBotSession({
    phoneHash,
    customerId: decision.customerId ?? stored?.customerId ?? null,
    state: decision.state,
    context: decision.context,
    lastInboundAt: input.receivedAt.toISOString(),
    expiresAt: new Date(input.now.getTime() + BOT_SESSION_TTL_MINUTES * 60_000).toISOString(),
  });

  if (saved.status === "error") {
    // Nothing was sent yet; a provider retry can run the same decision again.
    return { status: "retry", reason: "session_unavailable" };
  }

  return sendReplies(reply, decision.replies);
}

async function sendReplies(
  reply: BotReply,
  replies: readonly string[],
): Promise<InboundTextOutcome> {
  if (replies.length === 0) {
    return { status: "ignored", reason: "no_reply" };
  }

  let sent = 0;

  for (const text of replies) {
    const result = await reply(text);

    if (result.status === "sent") {
      sent += 1;
    }
  }

  return sent > 0 ? { status: "replied" } : { status: "handled", replyFailed: true };
}

// ---------------------------------------------------------------------------
// STOP
// ---------------------------------------------------------------------------

/**
 * A marketing opt-out revokes `marketing_messages` only.
 *
 * Decision: `booking_messages` is NOT revoked. WhatsApp's own stop control
 * ("Offers and announcements") applies to marketing template messages, and
 * the service/utility messages about an active booking are a separate
 * transactional purpose (official docs checked 2026-12-23). The shop still
 * honours a request to stop everything if the customer says so to a person;
 * the bot only implements the marketing stop the SPEC requires.
 */
async function handleStop(
  mobile: string,
  input: InboundTextInput,
  reply: BotReply,
): Promise<InboundTextOutcome> {
  const revoked = await revokeMarketingConsent({
    mobile,
    source: "whatsapp_stop",
    now: input.now,
  });

  if (revoked.status === "retry") {
    return { status: "retry", reason: revoked.reason };
  }

  // Best effort: a STOP also returns the conversation to the menu.
  await saveBotSession({
    phoneHash: whatsappPhoneHash(mobile),
    customerId: revoked.status === "revoked" ? revoked.customerId : null,
    state: "menu",
    context: {},
    lastInboundAt: input.receivedAt.toISOString(),
    expiresAt: new Date(input.now.getTime() + BOT_SESSION_TTL_MINUTES * 60_000).toISOString(),
  });

  if (!input.canReply) {
    return { status: "handled", replyFailed: false };
  }

  const sent = await reply(stopConfirmedMessage());

  return sent.status === "sent" ? { status: "replied" } : { status: "handled", replyFailed: true };
}

// ---------------------------------------------------------------------------
// The state machine
// ---------------------------------------------------------------------------

interface DecideInput {
  command: BotInput;
  text: string | null;
  messageType: string;
  profileName: string | null;
  messageId: string;
  mobile: string;
  now: Date;
  timeZone: string;
  state: BotSessionState;
  context: Record<string, unknown>;
}

async function decide(input: DecideInput): Promise<Decision> {
  const { state, context } = input;
  let command = input.command;

  // "0" is the universal way back to the menu.
  if (command.kind === "number" && command.value === 0) {
    command = { kind: "menu" };
  }

  if (state === "menu" && command.kind === "number") {
    command = MENU_NUMBERS[command.value] ?? command;
  }

  switch (command.kind) {
    case "menu":
      return ok("menu", {}, [menuMessage()]);
    case "book":
      return startBooking();
    case "prices":
      return pricesReply();
    case "hours":
      return hoursReply();
    case "manage":
      return manageReply(input);
    case "human":
      return handoffDecision(input);
    case "number":
      return selectionReply(input, command.value);
    case "date":
      return state === "book_date"
        ? dateReply(input, command.value)
        : ok(state, context, [invalidChoiceMessage()]);
    case "stop":
      // STOP never reaches here (handled before the state machine); a reset is
      // the safe answer if a future caller routes it differently.
      return ok("menu", {}, [stopConfirmedMessage()]);
    case "unknown":
      return handoffDecision(input);
  }
}

function ok(
  state: BotSessionState,
  context: Record<string, unknown>,
  replies: string[],
  customerId?: string | null,
): Decision {
  return {
    kind: "ok",
    state,
    context,
    replies,
    ...(customerId === undefined ? {} : { customerId }),
  };
}

function retry(reason: string): Decision {
  return { kind: "retry", reason };
}

// ---------------------------------------------------------------------------
// Book
// ---------------------------------------------------------------------------

interface StoredService {
  id: string;
  slug: string;
  name: string;
  pricePaise: number;
  durationMinutes: number;
}

interface StoredSlot {
  startsAt: string;
  staffId: string;
}

function readString(context: Record<string, unknown>, key: string): string | null {
  const value = context[key];

  return typeof value === "string" && value.length > 0 ? value : null;
}

function readServices(context: Record<string, unknown>): StoredService[] {
  const value = context.services;

  if (!Array.isArray(value)) {
    return [];
  }

  const services: StoredService[] = [];

  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }

    const row = entry as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id : null;
    const slug = typeof row.slug === "string" ? row.slug : null;
    const name = typeof row.name === "string" ? row.name : null;
    const pricePaise = typeof row.pricePaise === "number" ? row.pricePaise : null;
    const durationMinutes = typeof row.durationMinutes === "number" ? row.durationMinutes : null;

    if (
      id !== null &&
      slug !== null &&
      name !== null &&
      pricePaise !== null &&
      durationMinutes !== null
    ) {
      services.push({ id, slug, name, pricePaise, durationMinutes });
    }
  }

  return services;
}

function readSlots(context: Record<string, unknown>): StoredSlot[] {
  const value = context.slots;

  if (!Array.isArray(value)) {
    return [];
  }

  const slots: StoredSlot[] = [];

  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }

    const row = entry as Record<string, unknown>;

    if (typeof row.startsAt === "string" && typeof row.staffId === "string") {
      slots.push({ startsAt: row.startsAt, staffId: row.staffId });
    }
  }

  return slots;
}

async function loadServices(): Promise<
  { status: "ok"; services: StoredService[] } | { status: "error" }
> {
  const services = await getPublishedServices();

  if (services.status === "error") {
    return { status: "error" };
  }

  return {
    status: "ok",
    services: services.data.map((service) => ({
      id: service.id,
      slug: service.slug,
      name: service.name,
      pricePaise: service.pricePaise,
      durationMinutes: service.durationMinutes,
    })),
  };
}

async function startBooking(): Promise<Decision> {
  const loaded = await loadServices();

  if (loaded.status === "error") {
    return retry("catalogue_unavailable");
  }

  if (loaded.services.length === 0) {
    return ok("menu", {}, [catalogueUnavailableMessage(shop.phoneDisplay)]);
  }

  return ok("book_service", { services: loaded.services }, [serviceListMessage(loaded.services)]);
}

async function selectionReply(input: DecideInput, value: number): Promise<Decision> {
  if (input.state === "book_service") {
    const services = readServices(input.context);

    if (services.length === 0) {
      // A stale session with no offered list: start the flow cleanly.
      return startBooking();
    }

    const chosen = services[value - 1];

    if (chosen === undefined) {
      return ok("book_service", input.context, [invalidChoiceMessage()]);
    }

    return ok(
      "book_date",
      {
        serviceId: chosen.id,
        serviceSlug: chosen.slug,
        serviceName: chosen.name,
      },
      [datePromptMessage(chosen.name)],
    );
  }

  if (input.state === "book_slot") {
    const slots = readSlots(input.context);
    const serviceId = readString(input.context, "serviceId");
    const serviceName = readString(input.context, "serviceName") ?? "your service";

    if (slots.length === 0) {
      return ok("book_date", input.context, [datePromptMessage(serviceName)]);
    }

    const chosen = slots[value - 1];

    if (chosen === undefined || serviceId === null) {
      return ok("book_slot", input.context, [invalidChoiceMessage()]);
    }

    return holdReply(input, serviceId, chosen);
  }

  // menu state numbers were already mapped; anything else is not a choice.
  return ok(input.state, input.context, [invalidChoiceMessage()]);
}

async function dateReply(input: DecideInput, expression: string): Promise<Decision> {
  const serviceId = readString(input.context, "serviceId");
  const serviceName = readString(input.context, "serviceName");

  if (serviceId === null || serviceName === null) {
    return startBooking();
  }

  const today = todayKey(input.timeZone, input.now);
  const date =
    expression === "today" ? today : expression === "tomorrow" ? addDays(today, 1) : expression;

  if (!isLocalDate(date)) {
    return ok("book_date", input.context, [
      "That date isn't valid. Reply TODAY, TOMORROW or a date like 2026-12-24.",
    ]);
  }

  const availability = await getAvailability(
    { service: serviceId, from: date, to: date },
    input.now,
  );

  if (availability.status === "error") {
    if (availability.error.status === 404) {
      return ok("menu", {}, ["That service is no longer available.", menuMessage()]);
    }

    if (availability.error.status === 503) {
      return retry("availability_unavailable");
    }

    return ok("menu", {}, [bookingUnavailableMessage(shop.phoneDisplay)]);
  }

  const staffNames = new Map(
    availability.data.barbers.map((barber) => [barber.staffId, barber.displayName]),
  );
  const slots = availability.data.anyBarber.slice(0, MAX_SLOTS_SHOWN);

  if (slots.length === 0) {
    return ok("book_date", input.context, [
      noSlotsMessage(formatDateInZone(`${date}T12:00:00.000Z`, input.timeZone)),
    ]);
  }

  const lines: SlotLine[] = slots.map((slot) => ({
    startsAt: slot.startsAt,
    staffName: staffNames.get(slot.staffId) ?? null,
  }));

  return ok(
    "book_slot",
    {
      ...input.context,
      date,
      slots,
    },
    [
      slotsMessage({
        serviceName,
        dateLabel: formatDateInZone(`${date}T12:00:00.000Z`, input.timeZone),
        slots: lines,
        timeZone: input.timeZone,
      }),
    ],
  );
}

async function holdReply(
  input: DecideInput,
  serviceId: string,
  slot: StoredSlot,
): Promise<Decision> {
  const hold = await createHold(
    { serviceId, startsAt: slot.startsAt, staffId: slot.staffId },
    input.now,
  );

  if (hold.status === "ok") {
    const slug = readString(input.context, "serviceSlug") ?? "";

    return ok("menu", {}, [
      holdCreatedMessage({
        startsAt: hold.data.startsAt,
        expiresAt: hold.data.expiresAt,
        bookUrl: `${siteUrl()}/book${slug === "" ? "" : `?service=${encodeURIComponent(slug)}`}`,
        timeZone: input.timeZone,
      }),
    ]);
  }

  if (hold.error.code === "SLOT_TAKEN") {
    const date = readString(input.context, "date");
    const serviceName = readString(input.context, "serviceName") ?? "your service";

    if (date !== null) {
      const availability = await getAvailability(
        { service: serviceId, from: date, to: date },
        input.now,
      );

      if (availability.status === "ok") {
        const staffNames = new Map(
          availability.data.barbers.map((barber) => [barber.staffId, barber.displayName]),
        );
        const slots = availability.data.anyBarber.slice(0, MAX_SLOTS_SHOWN);

        if (slots.length > 0) {
          return ok("book_slot", { ...input.context, slots }, [
            slotTakenMessage(),
            slotsMessage({
              serviceName,
              dateLabel: formatDateInZone(`${date}T12:00:00.000Z`, input.timeZone),
              slots: slots.map((entry) => ({
                startsAt: entry.startsAt,
                staffName: staffNames.get(entry.staffId) ?? null,
              })),
              timeZone: input.timeZone,
            }),
          ]);
        }
      }
    }

    return ok(
      "book_date",
      { serviceId, serviceName, serviceSlug: readString(input.context, "serviceSlug") },
      [slotTakenMessage(), datePromptMessage(serviceName)],
    );
  }

  if (hold.error.status === 503) {
    return retry("hold_unavailable");
  }

  return ok("menu", {}, [bookingUnavailableMessage(shop.phoneDisplay)]);
}

// ---------------------------------------------------------------------------
// Prices and hours
// ---------------------------------------------------------------------------

async function pricesReply(): Promise<Decision> {
  const services = await getPublishedServices();

  if (services.status === "error") {
    return retry("catalogue_unavailable");
  }

  const lines: ServiceLine[] = services.data.map((service) => ({
    name: service.name,
    pricePaise: service.pricePaise,
    durationMinutes: service.durationMinutes,
  }));

  return ok("menu", {}, [pricesMessage(lines)]);
}

export function formatClockTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());

  if (match === null) {
    return value;
  }

  const hour = Number(match[1]);
  const minute = match[2];
  const suffix = hour >= 12 ? "PM" : "AM";
  const display = hour % 12 === 0 ? 12 : hour % 12;

  return `${display}:${minute} ${suffix}`;
}

async function hoursReply(): Promise<Decision> {
  const hours = await listWorkingHours();
  let lines: string[] = [];

  if (hours.status === "ok" && hours.data.length > 0) {
    const shopWide = hours.data.filter((row) => row.staffId === null);
    const rows = shopWide.length > 0 ? shopWide : hours.data;
    const byDay = new Map<number, { opensAt: string; closesAt: string }>();

    for (const row of rows) {
      const current = byDay.get(row.weekday);

      byDay.set(row.weekday, {
        opensAt:
          current === undefined || row.opensAt < current.opensAt ? row.opensAt : current.opensAt,
        closesAt:
          current === undefined || row.closesAt > current.closesAt
            ? row.closesAt
            : current.closesAt,
      });
    }

    lines = [...byDay.entries()]
      .sort(([a], [b]) => a - b)
      .map(
        ([weekday, span]) =>
          `${WEEKDAY_NAMES[weekday] ?? `Day ${weekday}`}: ${formatClockTime(span.opensAt)} - ${formatClockTime(span.closesAt)}`,
      );
  }

  if (lines.length === 0) {
    // Verified shop facts (docs/SHOP.md) are the honest fallback when the
    // hours table has no rows; nothing is invented.
    lines = [`Every open day: ${shop.hours}`];
  }

  return ok("menu", {}, [
    hoursMessage({
      hoursLines: lines,
      closedDay: shop.closedDay,
      address: shop.address,
      phoneDisplay: shop.phoneDisplay,
    }),
  ]);
}

// ---------------------------------------------------------------------------
// Change / cancel and handoff
// ---------------------------------------------------------------------------

async function manageReply(input: DecideInput): Promise<Decision> {
  const customer = await findCustomerByMobile(input.mobile);

  if (customer.status === "error") {
    return retry("customer_unavailable");
  }

  if (customer.data === null) {
    return ok("menu", {}, [noUpcomingMessage()]);
  }

  const upcoming = await listUpcomingAppointments(customer.data.id, input.now.toISOString());

  if (upcoming.status === "error") {
    return retry("booking_unavailable");
  }

  const bookings = upcoming.data
    .filter(
      (appointment) =>
        UPCOMING_STATUSES.has(appointment.status) &&
        Date.parse(appointment.startsAt) > input.now.getTime(),
    )
    .slice(0, 3);

  if (bookings.length === 0) {
    return ok("menu", {}, [noUpcomingMessage()], customer.data.id);
  }

  return ok(
    "menu",
    {},
    [
      upcomingBookingsMessage({
        bookings: bookings.map((booking) => ({
          startsAt: booking.startsAt,
          status: booking.status,
        })),
        manageUrl: `${siteUrl()}/my-bookings`,
        timeZone: input.timeZone,
      }),
    ],
    customer.data.id,
  );
}

/** Summary of a customer message for the owner/desk: one line, bounded. */
export function summarizeInbound(text: string | null, messageType: string): string {
  const cleaned = (text ?? "")
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length === 0) {
    return `[${messageType} message]`;
  }

  return cleaned.length <= HANDOFF_SUMMARY_MAX
    ? cleaned
    : `${cleaned.slice(0, HANDOFF_SUMMARY_MAX - 1)}…`;
}

async function handoffDecision(input: DecideInput): Promise<Decision> {
  const replies = await handOff({
    mobile: input.mobile,
    profileName: input.profileName,
    summary: summarizeInbound(input.text, input.messageType),
    messageId: input.messageId,
    now: input.now,
  });

  return ok("menu", {}, replies);
}

async function handOff(input: {
  mobile: string;
  profileName: string | null;
  summary: string;
  messageId: string;
  now: Date;
}): Promise<string[]> {
  const contacts = await listDeskContacts();

  if (contacts.status === "error") {
    return [handoffUnavailableMessage(shop.phoneDisplay)];
  }

  const withEmail = contacts.data.find((contact) => (contact.email ?? "").trim().length > 0);
  const withMobile = contacts.data.find((contact) => (contact.mobile ?? "").trim().length > 0);
  const target = withEmail ?? withMobile;

  if (target === undefined) {
    return [handoffUnavailableMessage(shop.phoneDisplay)];
  }

  const channel = withEmail !== undefined ? "email" : "whatsapp";
  const recipient =
    withEmail !== undefined ? (withEmail.email ?? "").trim() : (withMobile?.mobile ?? "").trim();
  const rule = await findAutomationRuleByCode(HANDOFF_RULE_CODE);
  const templateId = rule.status === "ok" ? (rule.data?.templateId ?? null) : null;

  const enqueued = await enqueueNotification({
    dedupeKey: `${HANDOFF_RULE_CODE}:${input.messageId}`,
    customerId: null,
    appointmentId: null,
    templateId,
    channel,
    recipient,
    payload: {
      customer_label: input.profileName ?? input.mobile,
      sender_phone: input.mobile,
      message_summary: input.summary,
    },
    scheduledAt: input.now.toISOString(),
  });

  return enqueued.status === "ok"
    ? [handoffSentMessage()]
    : [handoffUnavailableMessage(shop.phoneDisplay)];
}
