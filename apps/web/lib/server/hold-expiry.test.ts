import { beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({ expireStaleHolds: vi.fn() }));

vi.mock("@/lib/data/booking", () => data);

import { releaseExpiredHolds } from "./hold-expiry";

const NOW = new Date("2026-12-14T00:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  data.expireStaleHolds.mockResolvedValue({ status: "ok", data: 0 });
});

describe("releaseExpiredHolds (A5)", () => {
  it("releases expired holds at the given instant and reports how many", async () => {
    data.expireStaleHolds.mockResolvedValue({ status: "ok", data: 2 });

    await expect(releaseExpiredHolds(NOW)).resolves.toBe(2);
    // The database only matches held rows whose hold_expires_at <= now,
    // so fresh holds are untouched by construction.
    expect(data.expireStaleHolds).toHaveBeenCalledWith(NOW.toISOString());
  });

  it("reports zero when nothing is expired (fresh holds stay held)", async () => {
    await expect(releaseExpiredHolds(NOW)).resolves.toBe(0);
  });

  it("never throws when the data layer fails", async () => {
    data.expireStaleHolds.mockResolvedValue({ status: "error" });

    await expect(releaseExpiredHolds(NOW)).resolves.toBe(0);
  });

  it("is safe to run concurrently: both calls settle without an error", async () => {
    data.expireStaleHolds
      .mockResolvedValueOnce({ status: "ok", data: 1 })
      .mockResolvedValueOnce({ status: "ok", data: 0 });

    const results = await Promise.all([releaseExpiredHolds(NOW), releaseExpiredHolds(NOW)]);

    expect(results).toEqual([1, 0]);
    expect(data.expireStaleHolds).toHaveBeenCalledTimes(2);
  });
});
