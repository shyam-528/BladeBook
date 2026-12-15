import { beforeEach, describe, expect, it, vi } from "vitest";

const booking = vi.hoisted(() => ({
  SETTINGS_DEFAULTS: {
    timeZone: "Asia/Kolkata",
    cleanupBufferMinutes: 5,
  },
  getBookingSettings: vi.fn(),
}));

vi.mock("@/lib/data/booking", () => booking);

const catalogueData = vi.hoisted(() => ({ getPublishedServices: vi.fn() }));

vi.mock("@/lib/data/catalogue", () => catalogueData);

const staffData = vi.hoisted(() => ({ getPublicBarberDirectory: vi.fn() }));

vi.mock("@/lib/data/staff", () => staffData);

import { CATALOGUE_CACHE_CONTROL, getServiceCatalogue, getStaffCatalogue } from "./catalogue";
import type { ServiceResult } from "./errors";

const SERVICE = {
  id: "d0000000-0000-4000-8000-000000000021",
  slug: "skin-fade",
  name: "Skin fade",
  description: "Clipper fade with a razor finish.",
  category: "Hair",
  pricePaise: 25000,
  durationMinutes: 30,
};

const BARBER = {
  id: "d0000000-0000-4000-8000-000000000003",
  displayName: "Bilal",
  title: "Senior barber",
  bio: "Ten years on the chair.",
  photoUrl: null,
  skills: [{ id: SERVICE.id, name: SERVICE.name }],
  workingDays: [],
};

function expectError<T>(result: ServiceResult<T>): {
  code: string;
  status: number;
  message: string;
} {
  if (result.status !== "error") {
    throw new Error("expected an error result");
  }

  return result.error;
}

function ok<T>(result: ServiceResult<T>): T {
  if (result.status !== "ok") {
    throw new Error(`expected ok, got ${result.error.code}`);
  }

  return result.data;
}

beforeEach(() => {
  vi.clearAllMocks();
  booking.getBookingSettings.mockResolvedValue({
    status: "ok",
    data: { timeZone: "Asia/Kolkata", cleanupBufferMinutes: 5 },
  });
  catalogueData.getPublishedServices.mockResolvedValue({ status: "ok", data: [SERVICE] });
  staffData.getPublicBarberDirectory.mockResolvedValue({
    status: "ok",
    data: { barbers: [BARBER], holidays: null },
  });
});

describe("getServiceCatalogue", () => {
  it("returns the published fields with the shop buffer and time zone", async () => {
    const result = ok(await getServiceCatalogue());

    expect(result).toEqual({
      services: [
        {
          id: SERVICE.id,
          slug: SERVICE.slug,
          name: SERVICE.name,
          description: SERVICE.description,
          category: SERVICE.category,
          pricePaise: 25000,
          durationMinutes: 30,
          bufferMinutes: 5,
        },
      ],
      timeZone: "Asia/Kolkata",
    });
    expect(catalogueData.getPublishedServices).toHaveBeenCalledTimes(1);
  });

  it("applies the configured cleanup buffer to every service", async () => {
    booking.getBookingSettings.mockResolvedValue({
      status: "ok",
      data: { timeZone: "Asia/Kolkata", cleanupBufferMinutes: 10 },
    });
    catalogueData.getPublishedServices.mockResolvedValue({
      status: "ok",
      data: [
        SERVICE,
        { ...SERVICE, id: "second", slug: "beard", name: "Beard trim", pricePaise: 8000 },
      ],
    });

    const result = ok(await getServiceCatalogue());

    expect(result.services.map((service) => service.bufferMinutes)).toEqual([10, 10]);
  });

  it("falls back to the documented defaults when settings fail", async () => {
    booking.getBookingSettings.mockResolvedValue({ status: "error" });

    const result = ok(await getServiceCatalogue());

    expect(result.timeZone).toBe("Asia/Kolkata");
    expect(result.services[0]?.bufferMinutes).toBe(5);
  });

  it("returns an empty menu as success, not as an error", async () => {
    catalogueData.getPublishedServices.mockResolvedValue({ status: "ok", data: [] });

    expect(ok(await getServiceCatalogue()).services).toEqual([]);
  });

  it("answers 503 instead of pretending the menu is empty", async () => {
    catalogueData.getPublishedServices.mockResolvedValue({ status: "error" });

    const error = expectError(await getServiceCatalogue());

    expect(error.code).toBe("BOOKING_UNAVAILABLE");
    expect(error.status).toBe(503);
    expect(error.message).toBe("The service menu is unavailable right now.");
  });

  it("exposes a shared-cache policy, never a private one", () => {
    expect(CATALOGUE_CACHE_CONTROL).toBe(
      "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
    );
  });
});

describe("getStaffCatalogue", () => {
  it("maps the public directory to bookable staff and service ids", async () => {
    const result = ok(await getStaffCatalogue());

    expect(result).toEqual({
      staff: [
        {
          id: BARBER.id,
          displayName: "Bilal",
          title: "Senior barber",
          bio: "Ten years on the chair.",
          photoUrl: null,
          serviceIds: [SERVICE.id],
        },
      ],
    });
  });

  it("never leaks working hours or holidays into the public feed", async () => {
    const result = ok(await getStaffCatalogue());
    const serialised = JSON.stringify(result);

    expect(serialised).not.toContain("workingDays");
    expect(serialised).not.toContain("holidays");
  });

  it("answers 503 when the directory read fails", async () => {
    staffData.getPublicBarberDirectory.mockResolvedValue({ status: "error" });

    const error = expectError(await getStaffCatalogue());

    expect(error.code).toBe("BOOKING_UNAVAILABLE");
    expect(error.status).toBe(503);
    expect(error.message).toBe("The barber list is unavailable right now.");
  });

  it("fails closed instead of reporting a barber with no skills", async () => {
    staffData.getPublicBarberDirectory.mockResolvedValue({
      status: "ok",
      data: { barbers: [{ ...BARBER, skills: null }], holidays: null },
    });

    const error = expectError(await getStaffCatalogue());

    expect(error.code).toBe("BOOKING_UNAVAILABLE");
    expect(error.status).toBe(503);
  });

  it("returns an empty list as success", async () => {
    staffData.getPublicBarberDirectory.mockResolvedValue({
      status: "ok",
      data: { barbers: [], holidays: null },
    });

    expect(ok(await getStaffCatalogue()).staff).toEqual([]);
  });
});
