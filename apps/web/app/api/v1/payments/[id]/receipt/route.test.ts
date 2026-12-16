import { beforeEach, describe, expect, it, vi } from "vitest";

const payments = vi.hoisted(() => ({ getPaymentReceipt: vi.fn() }));
const rateLimit = vi.hoisted(() => ({
  checkMeRequestLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock("@/lib/server/payments", () => payments);
vi.mock("@/lib/server/rate-limit", () => rateLimit);

import { buildReceipt, receiptNumberFor } from "@/lib/domain/receipt";
import { GET } from "./route";

const PAYMENT_ID = "d0000000-0000-4000-8000-000000000081";
const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";

const RECEIPT = buildReceipt({
  receiptNumber: receiptNumberFor(PAYMENT_ID),
  issuedAt: new Date("2026-12-15T10:00:00.000Z"),
  timeZone: "Asia/Kolkata",
  shop: {
    name: "HoneyGlow",
    address: "CNR School opposite, Walajapet, Ranipet",
    phone: "+91 95383 29732",
  },
  appointment: {
    id: APPOINTMENT_ID,
    status: "confirmed",
    startsAt: "2026-12-15T12:00:00.000Z",
    staffName: "Barber A",
    pricePaise: 20000,
    services: [{ name: "Haircut", pricePaise: 20000, quantity: 1 }],
  },
  payments: [
    {
      id: PAYMENT_ID,
      purpose: "deposit",
      status: "captured",
      amountPaise: 10000,
      method: "upi",
      createdAt: "2026-12-10T10:00:00.000Z",
    },
  ],
  refunds: [],
});

function get(token: string | null = "manage-token", query = ""): Request {
  return new Request(`http://localhost/api/v1/payments/${PAYMENT_ID}/receipt${query}`, {
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  });
}

const context = { params: Promise.resolve({ id: PAYMENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  payments.getPaymentReceipt.mockResolvedValue({ status: "ok", data: RECEIPT });
  rateLimit.clientIp.mockReturnValue(null);
  rateLimit.checkMeRequestLimit.mockResolvedValue({ status: "ok", data: true });
});

describe("GET /api/v1/payments/[id]/receipt", () => {
  it("returns the receipt as JSON for the booking owner", async () => {
    const response = await GET(get(), context);
    const body = (await response.json()) as { data: typeof RECEIPT };

    expect(response.status).toBe(200);
    expect(payments.getPaymentReceipt).toHaveBeenCalledWith("manage-token", PAYMENT_ID);
    expect(body.data.receiptNumber).toBe(receiptNumberFor(PAYMENT_ID));
    expect(body.data.gstInvoice).toBe(false);
    expect(body.data.totals.paidPaise).toBe(10000);
  });

  it("requires a manage token or session", async () => {
    const response = await GET(get(null), context);

    expect(response.status).toBe(401);
    expect(payments.getPaymentReceipt).not.toHaveBeenCalled();
  });

  it("answers a non-owner exactly like an unknown payment", async () => {
    payments.getPaymentReceipt.mockResolvedValue({
      status: "error",
      error: { code: "PAYMENT_NOT_FOUND", message: "Unknown.", status: 404 },
    });

    expect((await GET(get("someone-elses-token"), context)).status).toBe(404);
  });

  it("answers 429 when the IP is over its read budget", async () => {
    rateLimit.checkMeRequestLimit.mockResolvedValue({
      status: "error",
      error: { code: "RATE_LIMITED", message: "Too many requests.", status: 429 },
    });

    expect((await GET(get(), context)).status).toBe(429);
    expect(payments.getPaymentReceipt).not.toHaveBeenCalled();
  });

  it("renders a printable HTML variant of the same receipt", async () => {
    const response = await GET(get("manage-token", "?format=html"), context);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html).toContain("HoneyGlow");
    expect(html).toContain("not a GST invoice");
    expect(html).toContain("Balance due");
  });
});
