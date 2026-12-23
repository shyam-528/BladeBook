import { beforeEach, describe, expect, it, vi } from "vitest";

const bookingData = vi.hoisted(() => ({
  findCustomerByMobile: vi.fn(),
  insertAuditLog: vi.fn(),
  upsertConsent: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => bookingData);

const customerData = vi.hoisted(() => ({ listConsents: vi.fn() }));

vi.mock("@/lib/data/customer", () => customerData);

import { revokeMarketingConsent } from "./marketing-opt-out";

const NOW = new Date("2026-12-23T10:00:00.000Z");
const CUSTOMER_ID = "c0000000-0000-4000-8000-000000000001";
const MOBILE = "+919876543210";

beforeEach(() => {
  vi.clearAllMocks();
  bookingData.findCustomerByMobile.mockResolvedValue({
    status: "ok",
    data: { id: CUSTOMER_ID, fullName: "Asha" },
  });
  customerData.listConsents.mockResolvedValue({
    status: "ok",
    data: [
      {
        type: "marketing_messages",
        granted: true,
        grantedAt: "2026-12-01T09:00:00.000Z",
        revokedAt: null,
        updatedAt: "2026-12-01T09:00:00.000Z",
      },
    ],
  });
  bookingData.upsertConsent.mockResolvedValue({ status: "ok", data: true });
  bookingData.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
});

describe("revokeMarketingConsent", () => {
  it("revokes marketing only, keeps the last grant time and audits it", async () => {
    await expect(
      revokeMarketingConsent({ mobile: MOBILE, source: "whatsapp_stop", now: NOW }),
    ).resolves.toEqual({ status: "revoked", customerId: CUSTOMER_ID });

    expect(bookingData.upsertConsent).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      type: "marketing_messages",
      granted: false,
      source: "whatsapp_stop",
      nowIso: NOW.toISOString(),
      grantedAtIso: "2026-12-01T09:00:00.000Z",
    });

    expect(bookingData.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "consent.marketing_stopped",
        entityTable: "consents",
        entityId: CUSTOMER_ID,
        actorRole: "whatsapp_customer",
        after: { type: "marketing_messages", granted: false, source: "whatsapp_stop" },
      }),
    );
  });

  it("records the platform preference source too", async () => {
    await revokeMarketingConsent({ mobile: MOBILE, source: "whatsapp_preference", now: NOW });

    expect(bookingData.upsertConsent).toHaveBeenCalledWith(
      expect.objectContaining({ source: "whatsapp_preference" }),
    );
  });

  it("revokes with no prior consent row (granted time null)", async () => {
    customerData.listConsents.mockResolvedValue({ status: "ok", data: [] });

    await revokeMarketingConsent({ mobile: MOBILE, source: "whatsapp_stop", now: NOW });

    expect(bookingData.upsertConsent).toHaveBeenCalledWith(
      expect.objectContaining({ granted: false, grantedAtIso: null }),
    );
  });

  it("reports an unknown number without writing", async () => {
    bookingData.findCustomerByMobile.mockResolvedValue({ status: "ok", data: null });

    await expect(
      revokeMarketingConsent({ mobile: MOBILE, source: "whatsapp_stop", now: NOW }),
    ).resolves.toEqual({ status: "no_customer" });

    expect(bookingData.upsertConsent).not.toHaveBeenCalled();
    expect(bookingData.insertAuditLog).not.toHaveBeenCalled();
  });

  it("asks for a retry when any write fails", async () => {
    bookingData.findCustomerByMobile.mockResolvedValue({ status: "error" });

    await expect(
      revokeMarketingConsent({ mobile: MOBILE, source: "whatsapp_stop", now: NOW }),
    ).resolves.toEqual({ status: "retry", reason: "customer_unavailable" });

    bookingData.findCustomerByMobile.mockResolvedValue({
      status: "ok",
      data: { id: CUSTOMER_ID, fullName: "Asha" },
    });
    customerData.listConsents.mockResolvedValue({ status: "error" });

    await expect(
      revokeMarketingConsent({ mobile: MOBILE, source: "whatsapp_stop", now: NOW }),
    ).resolves.toEqual({ status: "retry", reason: "consent_unavailable" });

    customerData.listConsents.mockResolvedValue({ status: "ok", data: [] });
    bookingData.upsertConsent.mockResolvedValue({ status: "error" });

    await expect(
      revokeMarketingConsent({ mobile: MOBILE, source: "whatsapp_stop", now: NOW }),
    ).resolves.toEqual({ status: "retry", reason: "consent_unavailable" });

    bookingData.upsertConsent.mockResolvedValue({ status: "ok", data: true });
    bookingData.insertAuditLog.mockResolvedValue({ status: "error" });

    await expect(
      revokeMarketingConsent({ mobile: MOBILE, source: "whatsapp_stop", now: NOW }),
    ).resolves.toEqual({ status: "retry", reason: "audit_unavailable" });
  });
});
