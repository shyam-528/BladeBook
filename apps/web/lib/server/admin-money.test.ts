import { beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  insertExpenseRow: vi.fn(),
  listExpenseRows: vi.fn(),
  loadCommissionRows: vi.fn(),
  loadMoneyRows: vi.fn(),
  listPaymentHistory: vi.fn(),
}));
const audit = vi.hoisted(() => ({ insertAuditLog: vi.fn() }));

vi.mock("@/lib/data/admin-money", () => data);
vi.mock("@/lib/data/booking", () => audit);

import {
  createExpense,
  exportMoneyCsv,
  loadCommission,
  loadMoneyDay,
  loadPaymentHistory,
  type MoneyActor,
} from "./admin-money";

const OWNER: MoneyActor = { staffId: "staff-owner", displayName: "Owner", role: "owner" };
const RECEPTIONIST: MoneyActor = {
  staffId: "staff-desk",
  displayName: "Desk",
  role: "receptionist",
};

const PAYMENT = {
  id: "p1",
  appointmentId: "a1",
  customerId: "c1",
  amountPaise: 20_000,
  currency: "INR",
  status: "captured" as const,
  method: "cash",
  purpose: "full",
  provider: "razorpay",
  providerPaymentId: "pay_1",
  providerOrderId: null,
  providerStatus: "captured",
  capturedAt: "2026-12-22T05:00:00.000Z",
  createdAt: "2026-12-22T04:59:00.000Z",
};

const REFUND = {
  id: "r1",
  paymentId: "p1",
  amountPaise: 5_000,
  reason: "Cancelled",
  status: "processed" as const,
  providerRefundId: "rfnd_1",
  processedAt: "2026-12-22T06:00:00.000Z",
  createdAt: "2026-12-22T05:59:00.000Z",
};

const APPOINTMENT = {
  id: "a1",
  staffId: "s1",
  customerId: "c1",
  status: "confirmed",
  startsAt: "2026-12-22T05:00:00.000Z",
  pricePaise: 50_000,
};

const STAFF = [{ id: "s1", displayName: "Barber A" }];
const CUSTOMER = [{ id: "c1", fullName: "Kumar", mobile: "+919876543210" }];

beforeEach(() => {
  vi.clearAllMocks();
  audit.insertAuditLog.mockResolvedValue({ status: "ok", data: true });
  data.loadMoneyRows.mockResolvedValue({
    status: "ok",
    data: {
      payments: [PAYMENT],
      refunds: [REFUND],
      appointments: [APPOINTMENT],
      staff: STAFF,
      customers: CUSTOMER,
    },
  });
  data.listExpenseRows.mockResolvedValue({ status: "ok", data: [] });
  data.insertExpenseRow.mockResolvedValue({ status: "ok", data: { id: "e1" } });
  data.loadCommissionRows.mockResolvedValue({
    status: "ok",
    data: { rules: [], lines: [], staff: STAFF },
  });
});

describe("loadMoneyDay", () => {
  it("denies a barber before reading money", async () => {
    const result = await loadMoneyDay(
      { staffId: "staff-b", displayName: "Barber", role: "barber" },
      "2026-12-22",
    );

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : "").toBe("FORBIDDEN");
    expect(data.loadMoneyRows).not.toHaveBeenCalled();
  });

  it("masks the mobile and sums the cash-up in integer paise", async () => {
    const result = await loadMoneyDay(RECEPTIONIST, "2026-12-22");

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(result.data.payments).toHaveLength(1);
    expect(result.data.payments[0]?.mobileMasked).toBe("+91 ••••• 3210");
    expect(JSON.stringify(result.data)).not.toContain("9876543210");
    expect(result.data.cashUp.capturedPaise).toBe(20_000);
    expect(result.data.cashUp.refundedPaise).toBe(5_000);
    expect(result.data.cashUp.netPaise).toBe(15_000);
    expect(result.data.cashUp.unpaid[0]).toMatchObject({
      appointmentId: "a1",
      barberName: "Barber A",
      customerName: "Kumar",
      balancePaise: 35_000,
    });
  });

  it("reports an unavailable load, never a half total", async () => {
    data.loadMoneyRows.mockResolvedValue({ status: "error" });

    const result = await loadMoneyDay(OWNER, "2026-12-22");

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : "").toBe("BOOKING_UNAVAILABLE");
  });

  it("rejects an invalid day", async () => {
    const result = await loadMoneyDay(OWNER, "2026-02-30");

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : "").toBe("VALIDATION_ERROR");
    expect(data.loadMoneyRows).not.toHaveBeenCalled();
  });
});

describe("createExpense", () => {
  const INPUT = {
    spentOn: "2026-12-22",
    category: "Supplies",
    amountPaise: 125_050,
    note: "Clippers",
  };

  it("denies a receptionist: expenses are owner-only under RLS", async () => {
    const result = await createExpense(RECEPTIONIST, INPUT);

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : "").toBe("FORBIDDEN");
    expect(data.insertExpenseRow).not.toHaveBeenCalled();
    expect(audit.insertAuditLog).not.toHaveBeenCalled();
  });

  it("rejects an invalid amount or date before writing", async () => {
    for (const input of [
      { ...INPUT, amountPaise: 0 },
      { ...INPUT, amountPaise: 10.5 },
      { ...INPUT, spentOn: "2026-02-30" },
      { ...INPUT, category: "  " },
    ]) {
      const result = await createExpense(OWNER, input);

      expect(result.status).toBe("error");
      expect(result.status === "error" ? result.error.code : "").toBe("VALIDATION_ERROR");
    }

    expect(data.insertExpenseRow).not.toHaveBeenCalled();
  });

  it("stores the local midnight instant and audits the write", async () => {
    const result = await createExpense(OWNER, INPUT);

    expect(result.status).toBe("ok");
    expect(data.insertExpenseRow).toHaveBeenCalledWith({
      category: "Supplies",
      amountPaise: 125_050,
      // 2026-12-22 00:00 IST
      spentAtIso: "2026-12-21T18:30:00.000Z",
      note: "Clippers",
      createdBy: "staff-owner",
    });
    expect(audit.insertAuditLog).toHaveBeenCalledWith({
      action: "money.expense.create",
      entityTable: "expenses",
      entityId: "e1",
      actorRole: "staff_owner",
      actorStaffId: "staff-owner",
      after: {
        category: "Supplies",
        amountPaise: 125_050,
        spentAt: "2026-12-21T18:30:00.000Z",
        noteLength: 8,
      },
    });
  });

  it("never copies the free-text expense note into the audit payload", async () => {
    await createExpense(OWNER, INPUT);

    expect(JSON.stringify(audit.insertAuditLog.mock.calls)).not.toContain("Clippers");
  });

  it("does not audit a failed insert", async () => {
    data.insertExpenseRow.mockResolvedValue({ status: "error" });

    const result = await createExpense(OWNER, INPUT);

    expect(result.status).toBe("error");
    expect(audit.insertAuditLog).not.toHaveBeenCalled();
  });
});

describe("exportMoneyCsv", () => {
  it("denies a barber", async () => {
    const result = await exportMoneyCsv(
      { staffId: "staff-b", displayName: "Barber", role: "barber" },
      "2026-12-22",
      "2026-12-22",
    );

    expect(result.status).toBe("error");
    expect(data.loadMoneyRows).not.toHaveBeenCalled();
  });

  it("exports payments and refunds for a receptionist without expenses", async () => {
    const result = await exportMoneyCsv(RECEPTIONIST, "2026-12-22", "2026-12-22");

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(data.listExpenseRows).not.toHaveBeenCalled();
    expect(result.data.filename).toBe("money-2026-12-22.csv");
    expect(result.data.csv).toContain("payment");
    expect(result.data.csv).toContain("refund");
    expect(result.data.csv).not.toContain("expense");
    expect(result.data.csv).toContain("+91 ••••• 3210");
    expect(result.data.csv).not.toContain("9876543210");
    expect(audit.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "money.export.csv", entityTable: "money_export" }),
    );
  });

  it("adds expense rows for the owner", async () => {
    data.listExpenseRows.mockResolvedValue({
      status: "ok",
      data: [
        {
          id: "e1",
          category: "Rent",
          amountPaise: 100_000,
          spentAt: "2026-12-22T06:00:00.000Z",
          note: null,
          createdAt: "2026-12-22T06:01:00.000Z",
        },
      ],
    });

    const result = await exportMoneyCsv(OWNER, "2026-12-22", "2026-12-22");

    expect(result.status).toBe("ok");
    expect(result.status === "ok" ? result.data.csv : "").toContain("expense");
    expect(data.listExpenseRows).toHaveBeenCalled();
  });

  it("fails closed: no CSV when the export audit cannot be written", async () => {
    audit.insertAuditLog.mockResolvedValue({ status: "error" });

    const result = await exportMoneyCsv(RECEPTIONIST, "2026-12-22", "2026-12-22");

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : "").toBe("BOOKING_UNAVAILABLE");
  });

  it("rejects a reversed range", async () => {
    const result = await exportMoneyCsv(OWNER, "2026-12-22", "2026-12-01");

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : "").toBe("VALIDATION_ERROR");
  });
});

describe("loadCommission", () => {
  it("is owner-only", async () => {
    const result = await loadCommission(RECEPTIONIST, "2026-12-01", "2026-12-22");

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : "").toBe("FORBIDDEN");
    expect(data.loadCommissionRows).not.toHaveBeenCalled();
  });

  it("computes commission for the owner", async () => {
    data.loadCommissionRows.mockResolvedValue({
      status: "ok",
      data: {
        rules: [
          {
            id: "rule-1",
            staffId: "s1",
            staffName: "Barber A",
            serviceId: null,
            serviceName: null,
            commissionPercent: 10,
            effectiveFrom: "2026-01-01",
            effectiveTo: null,
            isActive: true,
          },
        ],
        lines: [
          {
            appointmentId: "a1",
            staffId: "s1",
            serviceId: "svc-1",
            serviceName: "Haircut",
            startsAt: "2026-12-22T05:00:00.000Z",
            pricePaise: 20_000,
            quantity: 1,
          },
        ],
        staff: STAFF,
      },
    });

    const result = await loadCommission(OWNER, "2026-12-01", "2026-12-22");

    expect(result.status).toBe("ok");
    expect(result.status === "ok" ? result.data.totalCommissionPaise : -1).toBe(2_000);
    expect(result.status === "ok" ? result.data.rows[0]?.staffName : "").toBe("Barber A");
  });
});

describe("Desk receipts", () => {
  it("allows the desk to read payment history with masked phones but denies barbers", async () => {
    const result = await loadPaymentHistory({ ...OWNER, role: "barber" }, 1);
    expect(result).toMatchObject({ status: "error", error: { code: "FORBIDDEN" } });
    expect(data.listPaymentHistory).not.toHaveBeenCalled();
    data.listPaymentHistory.mockResolvedValue({
      status: "ok",
      data: {
        hasMore: false,
        rows: [
          {
            payment: { ...PAYMENT, provider: "desk", collectedBy: "Cashier" },
            customerName: "Test",
            mobile: "+919876543210",
            barberName: "Test staff",
          },
        ],
      },
    });
    const page = await loadPaymentHistory(RECEPTIONIST, 1);
    expect(page).toMatchObject({
      status: "ok",
      data: { payments: [{ collectedBy: "Cashier", amountPaise: 20000 }] },
    });
    expect(JSON.stringify(page)).not.toContain("9876543210");
  });
  it("counts a UPI receipt once and removes the settled appointment from outstanding balances", async () => {
    data.loadMoneyRows.mockResolvedValue({
      status: "ok",
      data: {
        payments: [
          { ...PAYMENT, method: "upi", amountPaise: 50000, provider: "desk", collectedBy: "Staff" },
        ],
        refunds: [],
        appointments: [APPOINTMENT],
        staff: STAFF,
        customers: CUSTOMER,
      },
    });
    const result = await loadMoneyDay(OWNER, "2026-12-22");
    expect(result).toMatchObject({
      status: "ok",
      data: { payments: [{ collectedBy: "Staff" }], cashUp: { capturedPaise: 50000, unpaid: [] } },
    });
    if (result.status === "ok")
      expect(result.data.cashUp.byMethod.find((row) => row.method === "upi")?.capturedPaise).toBe(
        50000,
      );
  });
});

it("attributes a later desk payment to the original barber without duplicating the appointment", async () => {
  data.loadMoneyRows.mockResolvedValue({
    status: "ok",
    data: {
      payments: [{ ...PAYMENT, provider: "desk", appointmentStaffId: "s1" }],
      refunds: [],
      appointments: [],
      staff: STAFF,
      customers: CUSTOMER,
    },
  });
  const result = await loadMoneyDay(OWNER, "2026-12-22");
  expect(result).toMatchObject({
    status: "ok",
    data: {
      payments: [{ barberName: "Barber A" }],
      cashUp: { byStaff: [{ staffId: "s1", capturedPaise: 20000 }], unpaid: [] },
    },
  });
});
