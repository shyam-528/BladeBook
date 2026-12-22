import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const moneyService = vi.hoisted(() => ({ exportMoneyCsv: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-money", () => moneyService);
// `connection()` needs the Next.js request store, absent in a unit-test process.
vi.mock("next/server", () => ({ connection: vi.fn().mockResolvedValue(undefined) }));

import { t } from "@/lib/messages";

import { GET } from "./route";

const ACTOR = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };

function request(query = ""): Request {
  return new Request(`http://localhost/admin/money/export${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(ACTOR);
  moneyService.exportMoneyCsv.mockResolvedValue({
    status: "ok",
    data: {
      csv: "type,day\r\npayment,2026-12-22\r\n",
      filename: "money-2026-12-22.csv",
      rowCount: 1,
    },
  });
});

describe("GET /admin/money/export", () => {
  it("returns the CSV as an attachment for the range", async () => {
    const response = await GET(request("?from=2026-12-01&to=2026-12-22"));

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("money");
    expect(moneyService.exportMoneyCsv).toHaveBeenCalledWith(ACTOR, "2026-12-01", "2026-12-22");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="money-2026-12-22.csv"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("type,day\r\npayment,2026-12-22\r\n");
  });

  it("rejects a reversed range without reading money", async () => {
    const response = await GET(request("?from=2026-12-22&to=2026-12-01"));

    expect(response.status).toBe(400);
    expect(await response.text()).toBe(t("admin.money.range.order"));
    expect(moneyService.exportMoneyCsv).not.toHaveBeenCalled();
  });

  it("rejects an over-long range", async () => {
    const response = await GET(request("?from=2025-01-01&to=2026-12-22"));

    expect(response.status).toBe(400);
    expect(moneyService.exportMoneyCsv).not.toHaveBeenCalled();
  });

  it("answers with the service status when the export fails", async () => {
    moneyService.exportMoneyCsv.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    const response = await GET(request("?from=2026-12-22&to=2026-12-22"));

    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  });

  it("defaults both ends of the range to today", async () => {
    await GET(request());

    const [, from, to] = moneyService.exportMoneyCsv.mock.calls[0] ?? [];

    expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(to).toBe(from);
  });
});
