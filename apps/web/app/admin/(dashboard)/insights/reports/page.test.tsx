import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
const data = vi.hoisted(() => ({
  loadMoneyRows: vi.fn(),
  loadInsightsRows: vi.fn(),
  requireAdminArea: vi.fn(),
}));
vi.mock("@/lib/admin/auth", () => data);
vi.mock("@/lib/data/booking", () => ({ insertAuditLog: vi.fn() }));
vi.mock("@/lib/data/admin-money", () => data);
vi.mock("@/lib/data/admin-insights", () => data);
import ReportsPage from "./page";
import { loadReports } from "@/lib/server/admin-reports";

const actor = { role: "owner", displayName: "Test", staffId: "s1" } as const;
const day = "2026-12-23";
const instant = "2026-12-22T18:30:00.000Z";
const payment = {
  id: "p",
  appointmentId: "a",
  customerId: "c",
  amountPaise: 12345,
  status: "captured",
  method: "upi",
  createdAt: instant,
  capturedAt: instant,
};
const refund = {
  id: "r",
  paymentId: "p",
  amountPaise: 2000,
  status: "processed",
  createdAt: instant,
  processedAt: instant,
};
const visit = {
  id: "a",
  staffId: "s1",
  pricePaise: 12345,
  customerId: "c",
  startsAt: instant,
  durationMinutes: 30,
  status: "completed",
  cancelledAt: null,
};
const empty = {
  payments: [],
  refunds: [],
  appointments: [],
  staff: [],
  customers: [],
  holidays: [],
  workingHours: [],
  freeCancelHours: 2,
};
function page(value = day) {
  return ReportsPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve({ day: value }),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  data.requireAdminArea.mockResolvedValue(actor);
  data.loadMoneyRows.mockResolvedValue({ status: "ok", data: empty });
  data.loadInsightsRows.mockResolvedValue({ status: "ok", data: empty });
});
it("uses the guarded page and shows empty states for a shop day and its ISO week", async () => {
  render(await page());
  expect(data.requireAdminArea).toHaveBeenCalledWith("insights");
  expect(screen.getByText(/No payments, refunds/)).toBeVisible();
  expect(screen.getByText(/No bookings or money/)).toBeVisible();
  expect(data.loadMoneyRows).toHaveBeenCalledWith(instant, "2026-12-23T18:30:00.000Z", {
    includeAppointmentHistory: true,
  });
  expect(data.loadInsightsRows).toHaveBeenCalledWith(
    "2026-12-20T18:30:00.000Z",
    "2026-12-27T18:30:00.000Z",
    "2026-12-21",
    "2026-12-27",
  );
});
it("ties daily and weekly totals to captures minus processed refunds, excluding failed payments, pending refunds and holds", async () => {
  const rows = {
    ...empty,
    payments: [payment, { ...payment, id: "failed", status: "failed" }],
    refunds: [refund, { ...refund, id: "pending", status: "pending" }],
    appointments: [
      visit,
      { ...visit, id: "b", status: "held" },
      { ...visit, id: "c", status: "expired" },
    ],
  };
  data.loadMoneyRows.mockResolvedValue({ status: "ok", data: rows });
  data.loadInsightsRows.mockResolvedValue({ status: "ok", data: rows });
  const totals = { capturedPaise: 12345, refundedPaise: 2000, netPaise: 10345 };
  expect(await loadReports(actor, day)).toMatchObject({
    status: "ok",
    cashUp: { ...totals, unpaid: [{ balancePaise: 2000 }] },
    week: { bookingsCount: 1, revenue: totals },
  });
  render(await page());
  expect(screen.getAllByText("₹103.45").length).toBeGreaterThan(1);
});
it.each(["barber", "receptionist"] as const)(
  "denies %s before reading even the daily totals",
  async (role) => {
    expect(await loadReports({ ...actor, role }, day)).toEqual({ status: "forbidden" });
    expect(data.loadMoneyRows).not.toHaveBeenCalled();
    expect(data.loadInsightsRows).not.toHaveBeenCalled();
  },
);
it("rejects impossible dates", async () => {
  render(await page("2026-02-30"));
  expect(screen.getByRole("alert")).toHaveTextContent("valid shop date");
  expect(data.loadMoneyRows).not.toHaveBeenCalled();
});
it("never presents a partial report as a valid total", async () => {
  data.loadInsightsRows.mockResolvedValue({ status: "error" });
  render(await page());
  expect(screen.getByText("Reports could not load")).toBeVisible();
  expect(screen.queryByText(/No payments/)).toBeNull();
});
