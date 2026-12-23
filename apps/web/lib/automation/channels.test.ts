import { describe, expect, it } from "vitest";
import {
  messageAudience,
  recipientKind,
  routeMessageChannel,
  type ChannelRouteInput,
} from "./channels";

function route(overrides: Partial<ChannelRouteInput> = {}) {
  return routeMessageChannel({
    requested: "whatsapp",
    configured: ["whatsapp", "email", "sms"],
    recipient: "+919876543210",
    audience: "customer",
    kind: "utility",
    ...overrides,
  });
}

describe("recipientKind", () => {
  it("recognises a phone number and an email address", () => {
    expect(recipientKind("+919876543210")).toBe("phone");
    expect(recipientKind("owner@example.test")).toBe("email");
  });

  it("rejects anything else instead of guessing", () => {
    expect(recipientKind("")).toBe("unknown");
    expect(recipientKind("12345")).toBe("unknown");
    expect(recipientKind("not-an-address")).toBe("unknown");
  });
});

describe("messageAudience", () => {
  it("marks owner report rules and leaves customer rules alone", () => {
    expect(messageAudience("a14_daily_cash_up")).toBe("owner");
    expect(messageAudience("a22_staff_schedule")).toBe("owner");
    expect(messageAudience("a25_weekly_report")).toBe("owner");
    expect(messageAudience("a26_system_watch")).toBe("owner");
    expect(messageAudience("a11_whatsapp_bot_handoff")).toBe("owner");
    expect(messageAudience("a12_payment_receipt")).toBe("customer");
    expect(messageAudience(null)).toBe("customer");
  });

  it("treats the barber copy of the A4 change notice as an operational message", () => {
    expect(messageAudience("a4_barber_change")).toBe("owner");
    expect(messageAudience("a4_booking_change")).toBe("customer");
  });

  it("keeps the customer copy of A7/A10 customer-facing and their desk copies operational", () => {
    expect(messageAudience("a7_late_alert")).toBe("customer");
    expect(messageAudience("a7_late_desk_alert")).toBe("owner");
    expect(messageAudience("a10_barber_absence")).toBe("customer");
    expect(messageAudience("a10_barber_absence_owner")).toBe("owner");
    expect(messageAudience("a6_waitlist_offer")).toBe("customer");
    expect(messageAudience("a9_queue_next")).toBe("customer");
  });
});

describe("routeMessageChannel", () => {
  it("keeps WhatsApp as the booking default", () => {
    expect(route()).toEqual({ status: "routed", channel: "whatsapp", preferred: true });
  });

  it("uses email for an owner report with an email recipient", () => {
    expect(
      route({ audience: "owner", recipient: "owner@example.test" }),
    ).toEqual({ status: "routed", channel: "email", preferred: false });
  });

  it("never emails a phone number or WhatsApps an email address", () => {
    expect(
      route({ requested: "email", recipient: "+919876543210", configured: ["email"] }),
    ).toEqual({ status: "unavailable", reason: "channel_not_configured" });
    expect(
      route({ requested: "whatsapp", recipient: "owner@example.test", configured: ["whatsapp"] }),
    ).toEqual({ status: "unavailable", reason: "channel_not_configured" });
  });

  it("falls back to the template channel when the row channel is not configured", () => {
    expect(
      route({
        requested: "whatsapp",
        templateChannel: "email",
        recipient: "owner@example.test",
        configured: ["email"],
      }),
    ).toEqual({ status: "routed", channel: "email", preferred: false });
  });

  it("uses SMS only as an essential fallback", () => {
    expect(route({ configured: ["sms"] })).toEqual({
      status: "routed",
      channel: "sms",
      preferred: false,
    });
    expect(route({ configured: ["sms"], kind: "marketing" })).toEqual({
      status: "unavailable",
      reason: "channel_not_configured",
    });
  });

  it("prefers WhatsApp over a requested SMS", () => {
    expect(route({ requested: "sms" })).toEqual({
      status: "routed",
      channel: "whatsapp",
      preferred: false,
    });
  });

  it("reports an unusable recipient", () => {
    expect(route({ recipient: "garbage" })).toEqual({
      status: "unavailable",
      reason: "recipient_invalid",
    });
  });

  it("reports when nothing configured can carry the message", () => {
    expect(route({ configured: [] })).toEqual({
      status: "unavailable",
      reason: "channel_not_configured",
    });
  });
});
