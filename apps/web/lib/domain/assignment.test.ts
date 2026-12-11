import { describe, expect, it } from "vitest";
import { assignBarber, combineSlots, localDateKey, type BarberAvailability } from "./assignment";

function at(iso: string): Date {
  return new Date(iso);
}

function barber(staffId: string, slots: string[], bookingsThatDay = 0): BarberAvailability {
  return { staffId, slots: slots.map(at), bookingsThatDay };
}

describe("assignBarber", () => {
  it("returns null when no barber is free at the requested slot", () => {
    const result = assignBarber({
      startsAt: at("2026-12-14T10:00:00.000Z"),
      barbers: [barber("a", ["2026-12-14T09:00:00.000Z"])],
    });

    expect(result).toBeNull();
  });

  it("returns null for an invalid requested instant", () => {
    const result = assignBarber({
      startsAt: new Date(Number.NaN),
      barbers: [barber("a", ["2026-12-14T09:00:00.000Z"])],
    });

    expect(result).toBeNull();
  });

  it("ignores barbers who are free earlier but not at the requested slot", () => {
    const result = assignBarber({
      startsAt: at("2026-12-14T10:00:00.000Z"),
      barbers: [
        barber("a", ["2026-12-14T09:00:00.000Z"]),
        barber("b", ["2026-12-14T10:00:00.000Z"]),
      ],
    });

    expect(result).toBe("b");
  });

  it("prefers the barber whose earliest free slot is earlier", () => {
    const result = assignBarber({
      startsAt: at("2026-12-14T10:00:00.000Z"),
      barbers: [
        barber("late", ["2026-12-14T10:00:00.000Z", "2026-12-14T11:00:00.000Z"]),
        barber("early", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"]),
      ],
    });

    expect(result).toBe("early");
  });

  it("breaks an earliest-slot tie by fewest bookings that day", () => {
    const result = assignBarber({
      startsAt: at("2026-12-14T10:00:00.000Z"),
      barbers: [
        barber("busy", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"], 4),
        barber("quiet", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"], 1),
      ],
    });

    expect(result).toBe("quiet");
  });

  it("breaks a bookings tie by staff id so the result is stable", () => {
    const input = {
      startsAt: at("2026-12-14T10:00:00.000Z"),
      barbers: [
        barber("staff-b", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"], 2),
        barber("staff-a", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"], 2),
      ],
    };

    expect(assignBarber(input)).toBe("staff-a");
    // Same input, same answer: no clock or random source is involved.
    expect(assignBarber(input)).toBe("staff-a");
  });

  it("does not depend on the order of the barber list", () => {
    const forward = assignBarber({
      startsAt: at("2026-12-14T10:00:00.000Z"),
      barbers: [
        barber("a", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"], 2),
        barber("b", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"], 2),
      ],
    });
    const reversed = assignBarber({
      startsAt: at("2026-12-14T10:00:00.000Z"),
      barbers: [
        barber("b", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"], 2),
        barber("a", ["2026-12-14T09:00:00.000Z", "2026-12-14T10:00:00.000Z"], 2),
      ],
    });

    expect(forward).toBe("a");
    expect(reversed).toBe("a");
  });
});

describe("combineSlots", () => {
  it("returns one ascending list of distinct starts", () => {
    const combined = combineSlots([
      barber("a", ["2026-12-14T10:00:00.000Z", "2026-12-14T09:00:00.000Z"]),
      barber("b", ["2026-12-14T10:00:00.000Z", "2026-12-14T11:00:00.000Z"]),
    ]);

    expect(combined.map((slot) => slot.toISOString())).toEqual([
      "2026-12-14T09:00:00.000Z",
      "2026-12-14T10:00:00.000Z",
      "2026-12-14T11:00:00.000Z",
    ]);
  });

  it("returns an empty list when nobody is free", () => {
    expect(combineSlots([])).toEqual([]);
  });
});

describe("localDateKey", () => {
  it("uses the shop time zone, not UTC", () => {
    // 20:00 UTC on 14 Dec is 01:30 on 15 Dec in Asia/Kolkata.
    expect(localDateKey(new Date("2026-12-14T20:00:00.000Z"), "Asia/Kolkata")).toBe("2026-12-15");
  });

  it("keeps the same date for an instant inside the local day", () => {
    expect(localDateKey(new Date("2026-12-14T10:00:00.000Z"), "Asia/Kolkata")).toBe("2026-12-14");
  });

  it("accepts an ISO string", () => {
    expect(localDateKey("2026-12-14T10:00:00+05:30", "Asia/Kolkata")).toBe("2026-12-14");
  });

  it("returns null for an invalid instant or zone", () => {
    expect(localDateKey("not-a-date", "Asia/Kolkata")).toBeNull();
    expect(localDateKey(new Date("2026-12-14T10:00:00.000Z"), "Not/AZone")).toBeNull();
  });
});
