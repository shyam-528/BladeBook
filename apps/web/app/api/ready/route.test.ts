import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { settings, services, staff } = vi.hoisted(() => ({
  settings: vi.fn(),
  services: vi.fn(),
  staff: vi.fn(),
}));

vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("@/lib/data/booking", () => ({ getBookingSettings: settings }));
vi.mock("@/lib/data/catalogue", () => ({ getPublishedServices: services }));
vi.mock("@/lib/server/catalogue", () => ({ getStaffCatalogue: staff }));

describe("GET /api/ready", () => {
  beforeEach(() => {
    settings.mockResolvedValue({ status: "ok" });
    services.mockResolvedValue({ status: "ok", data: [{ id: "cut" }] });
    staff.mockResolvedValue({ status: "ok", data: { staff: [{ serviceIds: ["cut"] }] } });
  });

  it("requires a published service with an assigned barber", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ready: true });
  });

  it("does not advertise production readiness until OTP delivery exists", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect((await GET()).status).toBe(503);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["settings", "staff", "empty", "unmatched", "exception"])(
    "fails closed without disclosing details for %s",
    async (cause) => {
      if (cause === "settings") settings.mockResolvedValue({ status: "error" });
      if (cause === "staff") staff.mockResolvedValue({ status: "error" });
      if (cause === "empty") services.mockResolvedValue({ status: "ok", data: [] });
      if (cause === "unmatched")
        services.mockResolvedValue({ status: "ok", data: [{ id: "wash" }] });
      if (cause === "exception") services.mockRejectedValue(new Error("internal details"));
      const response = await GET();
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ ready: false });
    },
  );
});
