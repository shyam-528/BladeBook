import { beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({ loadInsightsRows: vi.fn() }));

vi.mock("@/lib/data/admin-insights", () => data);

import type { InsightsRows } from "@/lib/data/admin-insights";

import { loadInsights, type InsightsActor } from "./admin-insights";

const OWNER: InsightsActor = { role: "owner" };
const RECEPTIONIST: InsightsActor = { role: "receptionist" };
const BARBER: InsightsActor = { role: "barber" };

function rows(overrides: Partial<InsightsRows> = {}): InsightsRows {
  return {
    payments: [
      {
        amountPaise: 20_000,
        status: "captured",
        capturedAt: "2026-12-22T05:00:00.000Z",
        createdAt: "2026-12-22T04:59:00.000Z",
      },
    ],
    refunds: [
      {
        amountPaise: 5_000,
        status: "processed",
        processedAt: "2026-12-22T06:00:00.000Z",
        createdAt: "2026-12-22T05:59:00.000Z",
      },
    ],
    appointments: [
      {
        id: "a1",
        staffId: "s1",
        customerId: "c1",
        status: "completed",
        startsAt: "2026-12-22T05:00:00.000Z",
        durationMinutes: 45,
        cancelledAt: null,
      },
    ],
    staff: [{ id: "s1", displayName: "Barber A" }],
    workingHours: [{ staffId: "s1", weekday: 2, opensAt: "09:00", closesAt: "18:00" }],
    holidays: [],
    freeCancelHours: 2,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  data.loadInsightsRows.mockResolvedValue({ status: "ok", data: rows() });
});

describe("loadInsights", () => {
  it("computes the five metrics for the owner from the shop-day window", async () => {
    const result = await loadInsights(OWNER, "2026-12-22", "2026-12-22");

    expect(data.loadInsightsRows).toHaveBeenCalledWith(
      "2026-12-21T18:30:00.000Z",
      "2026-12-22T18:30:00.000Z",
      "2026-12-22",
      "2026-12-22",
    );

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    const view = result.data;

    expect(view).toMatchObject({
      from: "2026-12-22",
      to: "2026-12-22",
      days: 1,
      timeZone: "Asia/Kolkata",
      hasAnyData: true,
    });
    expect(view.revenue).toMatchObject({
      capturedPaise: 20_000,
      refundedPaise: 5_000,
      netPaise: 15_000,
    });
    // Tuesday: 9 hours available = 540 minutes, 45 booked.
    expect(view.utilisation.overall).toMatchObject({
      bookedMinutes: 45,
      availableMinutes: 540,
      percent: 8.3,
    });
    expect(view.utilisation.rows[0]?.displayName).toBe("Barber A");
    expect(view.repeat).toMatchObject({ visitingCustomers: 1, repeatCustomers: 0, percent: 0 });
    expect(view.noShow).toMatchObject({ completed: 1, noShows: 0, percent: 0 });
    expect(view.peakHours.rows).toEqual([{ hour: 10, count: 1 }]);
  });

  it("denies a receptionist and a barber before reading data", async () => {
    for (const actor of [RECEPTIONIST, BARBER]) {
      const result = await loadInsights(actor, "2026-12-22", "2026-12-22");

      expect(result.status).toBe("error");
      expect(result.status === "error" ? result.error.code : "").toBe("FORBIDDEN");
    }

    expect(data.loadInsightsRows).not.toHaveBeenCalled();
  });

  it("validates the range before reading data", async () => {
    for (const [from, to] of [
      ["2026-12-22", "2026-12-21"],
      ["2026-02-30", "2026-03-01"],
      ["2025-01-01", "2026-12-22"],
    ] as const) {
      const result = await loadInsights(OWNER, from, to);

      expect(result.status).toBe("error");
      expect(result.status === "error" ? result.error.code : "").toBe("VALIDATION_ERROR");
    }

    expect(data.loadInsightsRows).not.toHaveBeenCalled();
  });

  it("reports an unavailable database as a retryable error", async () => {
    data.loadInsightsRows.mockResolvedValue({ status: "error" });

    const result = await loadInsights(OWNER, "2026-12-22", "2026-12-22");

    expect(result.status).toBe("error");
    expect(result.status === "error" ? result.error.code : "").toBe("BOOKING_UNAVAILABLE");
  });

  it("returns empty metrics, never NaN, when nothing was recorded", async () => {
    data.loadInsightsRows.mockResolvedValue({
      status: "ok",
      data: rows({
        payments: [],
        refunds: [],
        appointments: [],
        workingHours: [],
      }),
    });

    const result = await loadInsights(OWNER, "2026-12-22", "2026-12-22");

    expect(result.status).toBe("ok");

    if (result.status !== "ok") {
      return;
    }

    expect(result.data.hasAnyData).toBe(false);
    expect(result.data.revenue.netPaise).toBe(0);
    expect(result.data.utilisation.overall.percent).toBeNull();
    expect(result.data.repeat.percent).toBeNull();
    expect(result.data.noShow.percent).toBeNull();
    expect(result.data.peakHours.rows).toEqual([]);
  });
});
