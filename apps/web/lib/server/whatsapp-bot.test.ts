import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotifierSendResult } from "@/lib/integrations/notifier";

const rateLimit = vi.hoisted(() => ({ checkWhatsAppInboundLimit: vi.fn() }));

vi.mock("@/lib/server/rate-limit", () => rateLimit);

const botData = vi.hoisted(() => ({ findBotSession: vi.fn(), saveBotSession: vi.fn() }));

vi.mock("@/lib/data/whatsapp-bot", () => botData);

const bookingData = vi.hoisted(() => ({
  findCustomerByMobile: vi.fn(),
  getBookingSettings: vi.fn(),
  listUpcomingAppointments: vi.fn(),
  listWorkingHours: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const catalogueData = vi.hoisted(() => ({ getPublishedServices: vi.fn() }));

vi.mock("@/lib/data/catalogue", () => catalogueData);

const automationData = vi.hoisted(() => ({ listDeskContacts: vi.fn() }));

vi.mock("@/lib/data/automation", () => automationData);

const outboxData = vi.hoisted(() => ({
  enqueueNotification: vi.fn(),
  findAutomationRuleByCode: vi.fn(),
}));

vi.mock("@/lib/data/outbox", () => outboxData);

const optOut = vi.hoisted(() => ({ revokeMarketingConsent: vi.fn() }));

vi.mock("@/lib/server/marketing-opt-out", () => optOut);

const availabilityService = vi.hoisted(() => ({ getAvailability: vi.fn() }));

vi.mock("@/lib/server/availability", () => availabilityService);

const holdsService = vi.hoisted(() => ({ createHold: vi.fn() }));

vi.mock("@/lib/server/holds", () => holdsService);

import type { BotSessionRecord, SaveBotSessionInput } from "@/lib/data/whatsapp-bot";
import {
  BOT_SESSION_TTL_MINUTES,
  HANDOFF_RULE_CODE,
  handleInboundWhatsAppText,
  summarizeInbound,
  type BotReply,
  type InboundTextInput,
} from "./whatsapp-bot";

const NOW = new Date("2026-12-23T10:00:00.000Z");
const PHONE = "919876543210";
const SERVICE_ID = "s0000000-0000-4000-8000-000000000001";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const SLOT = "2026-12-24T05:00:00.000Z";

function input(overrides: Partial<InboundTextInput> = {}): InboundTextInput {
  return {
    phone: PHONE,
    messageId: "wamid.1",
    text: "MENU",
    messageType: "text",
    profileName: "Asha",
    receivedAt: NOW,
    now: NOW,
    canReply: true,
    ...overrides,
  };
}

function collector(): { reply: BotReply; sent: string[] } {
  const sent: string[] = [];
  const reply = vi.fn(async (text: string): Promise<NotifierSendResult> => {
    sent.push(text);
    return { status: "sent", providerMessageId: `provider-${sent.length}` };
  });

  return { reply, sent };
}

function services() {
  return [
    {
      id: SERVICE_ID,
      slug: "haircut",
      name: "Haircut",
      description: null,
      category: null,
      pricePaise: 20000,
      durationMinutes: 30,
    },
    {
      id: "s0000000-0000-4000-8000-000000000002",
      slug: "beard-trim",
      name: "Beard trim",
      description: null,
      category: null,
      pricePaise: 12000,
      durationMinutes: 20,
    },
  ];
}

function availability() {
  return {
    status: "ok",
    data: {
      service: {
        id: SERVICE_ID,
        slug: "haircut",
        name: "Haircut",
        pricePaise: 20000,
        durationMinutes: 30,
        bufferMinutes: 5,
      },
      from: "2026-12-24",
      to: "2026-12-24",
      timeZone: "Asia/Kolkata",
      barbers: [{ staffId: STAFF_ID, displayName: "Barber A", slots: [SLOT] }],
      anyBarber: [{ startsAt: SLOT, staffId: STAFF_ID }],
    },
  };
}

/** The fake bot table: find returns what the last save wrote. */
let session: BotSessionRecord | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  session = null;
  rateLimit.checkWhatsAppInboundLimit.mockResolvedValue({ status: "ok", data: true });
  botData.findBotSession.mockImplementation(async () => ({ status: "ok", data: session }));
  botData.saveBotSession.mockImplementation(async (saved: SaveBotSessionInput) => {
    session = {
      phoneHash: saved.phoneHash,
      customerId: saved.customerId,
      state: saved.state,
      context: saved.context,
      lastInboundAt: saved.lastInboundAt,
      expiresAt: saved.expiresAt,
    };

    return { status: "ok", data: true };
  });
  bookingData.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata" },
  });
  bookingData.findCustomerByMobile.mockResolvedValue({ status: "ok", data: null });
  bookingData.listUpcomingAppointments.mockResolvedValue({ status: "ok", data: [] });
  bookingData.listWorkingHours.mockResolvedValue({ status: "ok", data: [] });
  catalogueData.getPublishedServices.mockResolvedValue({ status: "ok", data: services() });
  automationData.listDeskContacts.mockResolvedValue({
    status: "ok",
    data: [
      {
        id: "staff-owner",
        displayName: "Owner",
        mobile: "+919000000001",
        email: "owner@example.test",
        roleCode: "owner",
      },
    ],
  });
  outboxData.findAutomationRuleByCode.mockResolvedValue({
    status: "ok",
    data: {
      id: "rule-1",
      code: HANDOFF_RULE_CODE,
      name: "A11 handoff",
      triggerEvent: "whatsapp.bot_handoff",
      channel: "whatsapp",
      templateId: "template-1",
      timingOffsetMinutes: 0,
      isEnabled: true,
    },
  });
  outboxData.enqueueNotification.mockResolvedValue({
    status: "ok",
    data: { id: "outbox-1", inserted: true },
  });
  optOut.revokeMarketingConsent.mockResolvedValue({
    status: "revoked",
    customerId: "c0000000-0000-4000-8000-000000000001",
  });
  availabilityService.getAvailability.mockResolvedValue(availability());
  holdsService.createHold.mockResolvedValue({
    status: "ok",
    data: {
      id: "h0000000-0000-4000-8000-000000000001",
      staffId: STAFF_ID,
      startsAt: SLOT,
      blockedUntil: "2026-12-24T05:35:00.000Z",
      expiresAt: "2026-12-24T10:05:00.000Z",
      pricePaise: 20000,
      durationMinutes: 30,
      manageToken: "manage-token",
    },
  });
});

describe("menu", () => {
  it("shows the menu and saves a session", async () => {
    const { reply, sent } = collector();

    await expect(handleInboundWhatsAppText(input(), reply)).resolves.toEqual({
      status: "replied",
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("1 Book");
    expect(sent[0]).toContain("STOP");
    expect(botData.saveBotSession).toHaveBeenCalledWith(
      expect.objectContaining({
        state: "menu",
        context: {},
        lastInboundAt: NOW.toISOString(),
        expiresAt: new Date(NOW.getTime() + BOT_SESSION_TTL_MINUTES * 60_000).toISOString(),
      }),
    );
  });

  it("maps the menu number 1 to the booking flow", async () => {
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "1" }), reply);

    expect(sent[0]).toContain("Choose a service");
    expect(sent[0]).toContain("1 Haircut - ₹200 (30 min)");
    expect(botData.saveBotSession).toHaveBeenCalledWith(
      expect.objectContaining({ state: "book_service" }),
    );
  });
});

describe("booking flow", () => {
  it("goes service -> date -> slot, creates a hold and sends the website link", async () => {
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "BOOK" }), reply);
    await handleInboundWhatsAppText(input({ text: "1" }), reply);
    await handleInboundWhatsAppText(input({ text: "2026-12-24" }), reply);
    await handleInboundWhatsAppText(input({ text: "1" }), reply);

    expect(availabilityService.getAvailability).toHaveBeenCalledWith(
      { service: SERVICE_ID, from: "2026-12-24", to: "2026-12-24" },
      NOW,
    );
    expect(holdsService.createHold).toHaveBeenCalledWith(
      { serviceId: SERVICE_ID, startsAt: SLOT, staffId: STAFF_ID },
      NOW,
    );
    expect(sent[sent.length - 1]).toContain("/book?service=haircut");
    expect(sent[sent.length - 1]).toContain("held");
    expect(botData.saveBotSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: "menu", context: {} }),
    );
  });

  it("keeps asking for a day when the day has no slots", async () => {
    availabilityService.getAvailability.mockResolvedValue({
      ...availability(),
      data: { ...availability().data, anyBarber: [] },
    });
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "BOOK" }), reply);
    await handleInboundWhatsAppText(input({ text: "1" }), reply);
    await handleInboundWhatsAppText(input({ text: "tomorrow" }), reply);

    expect(sent[sent.length - 1]).toContain("No free times");
    expect(botData.saveBotSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: "book_date" }),
    );
  });

  it("offers fresh slots when the hold loses the race", async () => {
    holdsService.createHold.mockResolvedValue({
      status: "error",
      error: { code: "SLOT_TAKEN", message: "taken", status: 409 },
    });
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "BOOK" }), reply);
    await handleInboundWhatsAppText(input({ text: "1" }), reply);
    await handleInboundWhatsAppText(input({ text: "2026-12-24" }), reply);
    await handleInboundWhatsAppText(input({ text: "1" }), reply);

    expect(sent[sent.length - 2]).toContain("just taken");
    expect(sent[sent.length - 1]).toContain("Free times");
    expect(botData.saveBotSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: "book_slot" }),
    );
  });

  it("retries on a temporary availability failure", async () => {
    availabilityService.getAvailability.mockResolvedValue({
      status: "error",
      error: { code: "BOOKING_UNAVAILABLE", message: "down", status: 503 },
    });
    const { reply } = collector();

    await handleInboundWhatsAppText(input({ text: "BOOK" }), reply);
    await handleInboundWhatsAppText(input({ text: "1" }), reply);

    await expect(handleInboundWhatsAppText(input({ text: "2026-12-24" }), reply)).resolves.toEqual({
      status: "retry",
      reason: "availability_unavailable",
    });
  });
});

describe("prices and hours", () => {
  it("lists the database prices", async () => {
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "3" }), reply);

    expect(sent[0]).toContain("Haircut - ₹200 (30 min)");
    expect(sent[0]).toContain("Beard trim - ₹120 (20 min)");
  });

  it("formats the working hours from the database", async () => {
    bookingData.listWorkingHours.mockResolvedValue({
      status: "ok",
      data: [{ staffId: null, weekday: 1, opensAt: "09:00:00", closesAt: "18:00:00" }],
    });
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "4" }), reply);

    expect(sent[0]).toContain("Monday: 9:00 AM - 6:00 PM");
    expect(sent[0]).toContain("Closed Tuesday");
  });

  it("falls back to the verified shop facts when the hours table is empty", async () => {
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "HOURS" }), reply);

    expect(sent[0]).toContain("7:00 AM to 8:00 PM");
  });
});

describe("change or cancel", () => {
  it("says no booking was found for an unknown number", async () => {
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "2" }), reply);

    expect(sent[0]).toContain("couldn't find an upcoming booking");
  });

  it("lists upcoming bookings with the My bookings link", async () => {
    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: "c0000000-0000-4000-8000-000000000001", fullName: "Asha" },
    });
    bookingData.listUpcomingAppointments.mockResolvedValue({
      status: "ok",
      data: [
        { id: "a1", status: "confirmed", startsAt: SLOT, holdExpiresAt: null },
        { id: "a2", status: "cancelled", startsAt: SLOT, holdExpiresAt: null },
      ],
    });
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "CHANGE" }), reply);

    expect(sent[0]).toContain("upcoming bookings");
    expect(sent[0]).toContain("/my-bookings");
    expect(sent.join("\n")).not.toContain("cancelled");
  });
});

describe("handoff", () => {
  it("enqueues an owner/desk message for an out-of-scope question", async () => {
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(
      input({ text: "Do you sell hair oil?", messageId: "wamid.HANDOFF" }),
      reply,
    );

    expect(sent[0]).toContain("passed this to the shop");
    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: `${HANDOFF_RULE_CODE}:wamid.HANDOFF`,
        channel: "email",
        recipient: "owner@example.test",
        templateId: "template-1",
        payload: expect.objectContaining({
          message_summary: "Do you sell hair oil?",
          sender_phone: "+919876543210",
        }),
      }),
    );
  });

  it("uses WhatsApp when the desk has only a mobile", async () => {
    automationData.listDeskContacts.mockResolvedValue({
      status: "ok",
      data: [
        {
          id: "staff-owner",
          displayName: "Owner",
          mobile: "+919000000001",
          email: null,
          roleCode: "owner",
        },
      ],
    });
    const { reply } = collector();

    await handleInboundWhatsAppText(input({ text: "HELP" }), reply);

    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "whatsapp", recipient: "+919000000001" }),
    );
  });

  it("is honest when no desk contact exists", async () => {
    automationData.listDeskContacts.mockResolvedValue({ status: "ok", data: [] });
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "HELP" }), reply);

    expect(sent[0]).toContain("couldn't reach the shop desk");
    expect(outboxData.enqueueNotification).not.toHaveBeenCalled();
  });

  it("handles a non-text message by handing off its type", async () => {
    const { reply } = collector();

    await handleInboundWhatsAppText(
      input({ text: null, messageType: "image", messageId: "wamid.IMAGE" }),
      reply,
    );

    expect(outboxData.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ message_summary: "[image message]" }),
      }),
    );
  });
});

describe("STOP", () => {
  it("revokes marketing, confirms, resets the session and is not rate limited", async () => {
    const { reply, sent } = collector();

    await expect(handleInboundWhatsAppText(input({ text: "STOP" }), reply)).resolves.toEqual({
      status: "replied",
    });

    expect(optOut.revokeMarketingConsent).toHaveBeenCalledWith({
      mobile: "+919876543210",
      source: "whatsapp_stop",
      now: NOW,
    });
    expect(rateLimit.checkWhatsAppInboundLimit).not.toHaveBeenCalled();
    expect(sent[0]).toContain("unsubscribed");
    expect(botData.saveBotSession).toHaveBeenCalledWith(expect.objectContaining({ state: "menu" }));
  });

  it("still revokes when the message is outside the reply window", async () => {
    const { reply, sent } = collector();

    await expect(
      handleInboundWhatsAppText(input({ text: "STOP", canReply: false }), reply),
    ).resolves.toEqual({ status: "handled", replyFailed: false });

    expect(optOut.revokeMarketingConsent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(0);
  });

  it("asks for a retry when the consent write fails", async () => {
    optOut.revokeMarketingConsent.mockResolvedValue({
      status: "retry",
      reason: "consent_unavailable",
    });
    const { reply, sent } = collector();

    await expect(handleInboundWhatsAppText(input({ text: "STOP" }), reply)).resolves.toEqual({
      status: "retry",
      reason: "consent_unavailable",
    });
    expect(sent).toHaveLength(0);
  });
});

describe("limits and session expiry", () => {
  it("drops a rate-limited message silently", async () => {
    rateLimit.checkWhatsAppInboundLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "slow down", status: 429 },
    });
    const { reply, sent } = collector();

    await expect(handleInboundWhatsAppText(input(), reply)).resolves.toEqual({
      status: "ignored",
      reason: "rate_limited",
    });
    expect(sent).toHaveLength(0);
    expect(botData.findBotSession).not.toHaveBeenCalled();
  });

  it("starts over at the menu when the session expired", async () => {
    session = {
      phoneHash: "a".repeat(64),
      customerId: null,
      state: "book_slot",
      context: {
        serviceId: SERVICE_ID,
        slots: [{ startsAt: SLOT, staffId: STAFF_ID }],
      },
      lastInboundAt: "2026-12-23T08:00:00.000Z",
      expiresAt: "2026-12-23T08:30:00.000Z",
    };
    const { reply, sent } = collector();

    await handleInboundWhatsAppText(input({ text: "1" }), reply);

    // In a fresh menu "1" means book, not "take the first stored slot".
    expect(holdsService.createHold).not.toHaveBeenCalled();
    expect(sent[0]).toContain("Choose a service");
    expect(botData.saveBotSession).toHaveBeenCalledWith(
      expect.objectContaining({ state: "book_service" }),
    );
  });

  it("asks for a retry when the session cannot be saved", async () => {
    botData.saveBotSession.mockResolvedValue({ status: "error" });
    const { reply, sent } = collector();

    await expect(handleInboundWhatsAppText(input(), reply)).resolves.toEqual({
      status: "retry",
      reason: "session_unavailable",
    });
    expect(sent).toHaveLength(0);
  });

  it("ignores a sender that is not an Indian mobile", async () => {
    const { reply } = collector();

    await expect(
      handleInboundWhatsAppText(input({ phone: "14155550123" }), reply),
    ).resolves.toEqual({ status: "ignored", reason: "unsupported_sender" });
  });

  it("ignores a message outside the service window", async () => {
    const { reply, sent } = collector();

    await expect(handleInboundWhatsAppText(input({ canReply: false }), reply)).resolves.toEqual({
      status: "ignored",
      reason: "outside_service_window",
    });
    expect(sent).toHaveLength(0);
  });

  it("reports a failed reply without retrying it", async () => {
    const reply = vi.fn(async (): Promise<NotifierSendResult> => ({
      status: "failed",
      retryable: false,
      error: "provider rejected",
    }));

    await expect(handleInboundWhatsAppText(input(), reply)).resolves.toEqual({
      status: "handled",
      replyFailed: true,
    });
  });
});

describe("summarizeInbound", () => {
  it("keeps one bounded line and strips control characters", () => {
    expect(summarizeInbound("Hi\nthere\u0000  friend", "text")).toBe("Hi there friend");
    expect(summarizeInbound(null, "audio")).toBe("[audio message]");
    expect(summarizeInbound("x".repeat(500), "text")).toHaveLength(300);
  });
});
