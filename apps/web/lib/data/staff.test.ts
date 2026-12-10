import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));

vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));

import { getPublicBarberDirectory, groupWorkingDays, mergeRanges, normaliseTime } from "./staff";

type QueryResult = { data: unknown; error: unknown };

/** A chainable PostgREST builder stand-in: every filter returns itself and awaiting it resolves the result. */
function thenableQuery(result: QueryResult) {
  const execute = Promise.resolve(result);
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    order: vi.fn(() => builder),
    then: execute.then.bind(execute),
  };

  return builder;
}

/** One result per table; an Error makes that table's request throw. */
function configureClient(tables: Record<string, QueryResult | Error>) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
  const from = vi.fn((table: string) => {
    const result = tables[table];

    if (result instanceof Error) {
      throw result;
    }

    return thenableQuery(result ?? { data: [], error: null });
  });
  mocks.createClient.mockReturnValue({ from });

  return from;
}

const barberRow = {
  id: "d0000000-0000-4000-8000-000000000003",
  display_name: "Barber A",
  title: "Barber",
  bio: null,
  photo_url: null,
};

const serviceRows = [
  { id: "d0000000-0000-4000-8000-000000000021", name: "Haircut" },
  { id: "d0000000-0000-4000-8000-000000000022", name: "Beard trim" },
];

afterEach(() => {
  vi.unstubAllEnvs();
  mocks.createClient.mockReset();
});

describe("public barber directory", () => {
  it("returns an empty directory without a client when Supabase is not configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

    await expect(getPublicBarberDirectory()).resolves.toEqual({
      status: "ok",
      data: { barbers: [], holidays: [] },
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("reads the public staff view and joins skills, working days and holidays", async () => {
    const from = configureClient({
      staff_public: { data: [barberRow], error: null },
      services: { data: serviceRows, error: null },
      staff_services: {
        data: [
          { staff_id: barberRow.id, service_id: serviceRows[1]!.id },
          { staff_id: barberRow.id, service_id: serviceRows[0]!.id },
        ],
        error: null,
      },
      working_hours: {
        data: [
          // Shop-wide hours are not one barber's working days.
          { staff_id: null, weekday: 1, opens_at: "07:00:00", closes_at: "20:00:00" },
          { staff_id: barberRow.id, weekday: 1, opens_at: "09:00:00", closes_at: "13:00:00" },
          { staff_id: barberRow.id, weekday: 1, opens_at: "14:00:00", closes_at: "18:00:00" },
          { staff_id: barberRow.id, weekday: 2, opens_at: "09:00:00", closes_at: "18:00:00" },
        ],
        error: null,
      },
      holidays: {
        data: [{ holiday_date: "2026-12-25", name: "Christmas", is_closed: true }],
        error: null,
      },
    });

    const result = await getPublicBarberDirectory();

    expect(result).toEqual({
      status: "ok",
      data: {
        barbers: [
          {
            id: barberRow.id,
            displayName: "Barber A",
            title: "Barber",
            bio: null,
            photoUrl: null,
            // Catalogue order, not the order of the mapping rows.
            skills: [
              { id: serviceRows[0]!.id, name: "Haircut" },
              { id: serviceRows[1]!.id, name: "Beard trim" },
            ],
            workingDays: [
              {
                weekday: 1,
                ranges: [
                  { opensAt: "09:00", closesAt: "13:00" },
                  { opensAt: "14:00", closesAt: "18:00" },
                ],
              },
              { weekday: 2, ranges: [{ opensAt: "09:00", closesAt: "18:00" }] },
            ],
          },
        ],
        holidays: [{ date: "2026-12-25", name: "Christmas", isClosed: true }],
      },
    });
    expect(from).toHaveBeenCalledWith("staff_public");
    expect(from).toHaveBeenCalledWith("services");
    expect(from).toHaveBeenCalledWith("staff_services");
    expect(from).toHaveBeenCalledWith("working_hours");
    expect(from).toHaveBeenCalledWith("holidays");
  });

  it("drops services that are not in the published catalogue", async () => {
    configureClient({
      staff_public: { data: [barberRow], error: null },
      services: { data: [serviceRows[0]], error: null },
      staff_services: {
        data: [
          { staff_id: barberRow.id, service_id: serviceRows[0]!.id },
          { staff_id: barberRow.id, service_id: "unpublished-service" },
        ],
        error: null,
      },
    });

    const result = await getPublicBarberDirectory();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data.barbers[0]?.skills).toEqual([{ id: serviceRows[0]!.id, name: "Haircut" }]);
    }
  });

  it("keeps the barbers but reports unknown fields when side reads fail", async () => {
    configureClient({
      staff_public: { data: [barberRow], error: null },
      services: { data: serviceRows, error: null },
      staff_services: { data: null, error: { message: "permission denied" } },
      working_hours: { data: null, error: { message: "denied" } },
      holidays: { data: null, error: { message: "denied" } },
    });

    const result = await getPublicBarberDirectory();

    expect(result).toEqual({
      status: "ok",
      data: {
        barbers: [
          {
            id: barberRow.id,
            displayName: "Barber A",
            title: "Barber",
            bio: null,
            photoUrl: null,
            skills: null,
            workingDays: null,
          },
        ],
        holidays: null,
      },
    });
  });

  it("reports an error when the staff view cannot be read", async () => {
    configureClient({
      staff_public: { data: null, error: { message: "denied" } },
    });

    await expect(getPublicBarberDirectory()).resolves.toEqual({ status: "error" });
  });

  it("reports a thrown request error", async () => {
    configureClient({ staff_public: new Error("network down") });

    await expect(getPublicBarberDirectory()).resolves.toEqual({ status: "error" });
  });
});

describe("working hours helpers", () => {
  it("normalises database time values to HH:MM", () => {
    expect(normaliseTime("09:00:00")).toBe("09:00");
    expect(normaliseTime("9:05")).toBe("09:05");
    expect(normaliseTime("18:30:15")).toBe("18:30");
  });

  it("merges overlapping and touching ranges but keeps real gaps", () => {
    expect(
      mergeRanges([
        { opensAt: "14:00:00", closesAt: "18:00:00" },
        { opensAt: "09:00", closesAt: "13:00" },
        { opensAt: "13:00", closesAt: "13:30" },
      ]),
    ).toEqual([
      { opensAt: "09:00", closesAt: "13:30" },
      { opensAt: "14:00", closesAt: "18:00" },
    ]);
  });

  it("groups rows per weekday in Monday-first order", () => {
    const days = groupWorkingDays([
      { weekday: 0, opensAt: "10:00", closesAt: "16:00" },
      { weekday: 1, opensAt: "09:00", closesAt: "18:00" },
      { weekday: 1, opensAt: "09:00", closesAt: "12:00" },
    ]);

    expect(days.map((day) => day.weekday)).toEqual([1, 0]);
    expect(days[0]?.ranges).toEqual([{ opensAt: "09:00", closesAt: "18:00" }]);
  });
});
