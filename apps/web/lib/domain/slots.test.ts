import { describe, expect, it } from "vitest";

import {
  DEFAULT_TIME_ZONE,
  generateSlots,
  localTimeToInstant,
  type GenerateSlotsInput,
  type SlotSettings,
  type Weekday,
  type WorkingHours,
} from "./slots";

const TIME_ZONE = DEFAULT_TIME_ZONE;

function hours(weekday: Weekday, opensAt: string, closesAt: string): WorkingHours {
  return { weekday, opensAt, closesAt };
}

function baseSettings(overrides: Partial<SlotSettings> = {}): SlotSettings {
  return {
    slotStepMinutes: 15,
    minNoticeMinutes: 30,
    bookAheadDays: 30,
    cleanupBufferMinutes: 5,
    timeZone: TIME_ZONE,
    ...overrides,
  };
}

function baseInput(overrides: Partial<GenerateSlotsInput> = {}): GenerateSlotsInput {
  return {
    from: "2026-01-05", // Monday
    to: "2026-01-05",
    workingHours: [hours(1, "09:00", "18:00")],
    service: { durationMinutes: 30, bufferMinutes: 5 },
    settings: baseSettings(),
    // 05:30 IST, well before opening.
    now: new Date("2026-01-05T00:00:00Z"),
    ...overrides,
  };
}

/** A Date for a wall time on a date in Asia/Kolkata (UTC+05:30, no DST). */
function ist(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+05:30`);
}

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function localTimes(slots: readonly Date[]): string[] {
  return slots.map((slot) => timeFormatter.format(slot));
}

function localDate(slot: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(slot);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function localDates(slots: readonly Date[]): string[] {
  return slots.map(localDate);
}

describe("generateSlots: normal days", () => {
  it("generates the full grid for a normal day", () => {
    const slots = generateSlots(baseInput());

    // 09:00-18:00, 30 min service + 5 min buffer, 15 min step -> last 17:15.
    expect(slots).toHaveLength(34);
    expect(slots[0]?.toISOString()).toBe("2026-01-05T03:30:00.000Z");
    expect(slots.at(-1)?.toISOString()).toBe(ist("2026-01-05", "17:15").toISOString());
  });

  it("returns slots in ascending order", () => {
    const slots = generateSlots(baseInput());

    for (let index = 1; index < slots.length; index += 1) {
      expect(slots[index]!.getTime()).toBeGreaterThan(slots[index - 1]!.getTime());
    }
  });

  it("generates across several days", () => {
    const slots = generateSlots(
      baseInput({
        from: "2026-01-05",
        to: "2026-01-07",
        workingHours: [
          hours(1, "09:00", "18:00"),
          hours(2, "09:00", "18:00"),
          hours(3, "09:00", "18:00"),
        ],
      }),
    );

    expect(slots).toHaveLength(34 * 3);
    expect(localDates(slots)[0]).toBe("2026-01-05");
    expect(localDates(slots).at(-1)).toBe("2026-01-07");
  });

  it("returns [] when no working hours match the weekday", () => {
    expect(generateSlots(baseInput({ from: "2026-01-06", to: "2026-01-06" }))).toEqual([]);
  });
});

describe("generateSlots: weekly off and breaks", () => {
  it("takes the weekly off from working hours data, not a hard-coded Tuesday", () => {
    const mondayOnly = generateSlots(baseInput({ from: "2026-01-05", to: "2026-01-06" }));
    expect(localDates(mondayOnly).every((date) => date === "2026-01-05")).toBe(true);

    const withTuesday = generateSlots(
      baseInput({
        from: "2026-01-05",
        to: "2026-01-06",
        workingHours: [hours(1, "09:00", "18:00"), hours(2, "09:00", "18:00")],
      }),
    );
    expect(localDates(withTuesday).filter((date) => date === "2026-01-06")).toHaveLength(34);
  });

  it("excludes the gap between two shifts (lunch break)", () => {
    const slots = generateSlots(
      baseInput({
        workingHours: [hours(1, "09:00", "13:00"), hours(1, "14:00", "18:00")],
      }),
    );
    const times = localTimes(slots);

    expect(times).toContain("12:15"); // 12:15 + 35 = 12:50
    expect(times).toContain("14:00");
    for (const breakTime of ["12:30", "12:45", "13:00", "13:15", "13:30", "13:45"]) {
      expect(times).not.toContain(breakTime);
    }
  });

  it("treats touching working-hours rows as one continuous window", () => {
    const split = generateSlots(
      baseInput({
        workingHours: [hours(1, "09:00", "13:00"), hours(1, "13:00", "18:00")],
      }),
    );
    const single = generateSlots(baseInput({ workingHours: [hours(1, "09:00", "18:00")] }));

    expect(split.map((slot) => slot.toISOString())).toEqual(
      single.map((slot) => slot.toISOString()),
    );
  });

  it("aligns each shift block from its own opening", () => {
    const slots = generateSlots(
      baseInput({
        workingHours: [hours(1, "09:00", "12:00"), hours(1, "14:07", "16:00")],
        service: { durationMinutes: 10, bufferMinutes: 0 },
      }),
    );
    const times = localTimes(slots);

    expect(times).toContain("14:07");
    expect(times).not.toContain("14:00");
  });

  it("de-duplicates slots from overlapping working-hours rows", () => {
    const slots = generateSlots(
      baseInput({
        workingHours: [hours(1, "09:00", "12:00"), hours(1, "10:00", "13:00")],
      }),
    );
    const iso = slots.map((slot) => slot.toISOString());

    expect(new Set(iso).size).toBe(iso.length);
  });

  it("excludes time off (lunch), including the clean-up buffer", () => {
    const slots = generateSlots(
      baseInput({
        timeOff: [{ startsAt: ist("2026-01-05", "13:00"), endsAt: ist("2026-01-05", "14:00") }],
      }),
    );
    const times = localTimes(slots);

    expect(times).toContain("12:15"); // ends 12:50, before the break
    expect(times).not.toContain("12:30"); // ends 13:05, overlaps the break
    expect(times).not.toContain("13:45"); // starts before the break ends
    expect(times).toContain("14:00");
  });

  it("returns no slots for a full day off", () => {
    const slots = generateSlots(
      baseInput({
        timeOff: [{ startsAt: ist("2026-01-05", "00:00"), endsAt: ist("2026-01-06", "00:00") }],
      }),
    );

    expect(slots).toEqual([]);
  });

  it("handles time off that crosses midnight", () => {
    const slots = generateSlots(
      baseInput({
        timeOff: [{ startsAt: "2026-01-04T22:00:00Z", endsAt: "2026-01-05T04:00:00Z" }],
      }),
    );
    const times = localTimes(slots);

    // 09:00 IST = 03:30Z; with the buffer it ends 04:05Z, inside the time off.
    expect(times).not.toContain("09:00");
    expect(times).not.toContain("09:15");
    // 09:30 IST = 04:00Z, exactly when the time off ends.
    expect(times).toContain("09:30");
  });
});

describe("generateSlots: holidays", () => {
  it("returns no slots on a closed holiday", () => {
    expect(
      generateSlots(baseInput({ holidays: [{ date: "2026-01-05", isClosed: true }] })),
    ).toEqual([]);
  });

  it("does not apply a holiday to another date", () => {
    const slots = generateSlots(baseInput({ holidays: [{ date: "2026-01-06", isClosed: true }] }));

    expect(slots).toHaveLength(34);
  });

  it("clips the day to special holiday hours", () => {
    const slots = generateSlots(
      baseInput({
        holidays: [{ date: "2026-01-05", isClosed: false, opensAt: "10:00", closesAt: "12:00" }],
      }),
    );
    const times = localTimes(slots);

    expect(times[0]).toBe("10:00");
    expect(times.at(-1)).toBe("11:15"); // 11:15 + 35 = 11:50; 11:30 would end 12:05
    expect(times).toHaveLength(6);
  });

  it("special holiday hours never extend beyond the shift", () => {
    const slots = generateSlots(
      baseInput({
        workingHours: [hours(1, "10:00", "18:00")],
        holidays: [{ date: "2026-01-05", isClosed: false, opensAt: "09:00", closesAt: "11:00" }],
      }),
    );
    const times = localTimes(slots);

    expect(times[0]).toBe("10:00");
    expect(times.at(-1)).toBe("10:15"); // 10:15 + 35 = 10:50; 10:30 would end 11:05
  });
});

describe("generateSlots: buffers and closing time", () => {
  it("moves the last slot earlier when the service has a buffer", () => {
    const noBuffer = generateSlots(
      baseInput({ service: { durationMinutes: 30, bufferMinutes: 0 } }),
    );
    const withBuffer = generateSlots(
      baseInput({ service: { durationMinutes: 30, bufferMinutes: 5 } }),
    );

    expect(localTimes(noBuffer).at(-1)).toBe("17:30");
    expect(localTimes(withBuffer).at(-1)).toBe("17:15");
  });

  it("falls back to the shop clean-up buffer", () => {
    const slots = generateSlots(
      baseInput({
        service: { durationMinutes: 30 },
        settings: baseSettings({ cleanupBufferMinutes: 5 }),
      }),
    );

    expect(localTimes(slots).at(-1)).toBe("17:15");
  });

  it("prefers the service buffer over the shop buffer", () => {
    const slots = generateSlots(
      baseInput({
        service: { durationMinutes: 30, bufferMinutes: 0 },
        settings: baseSettings({ cleanupBufferMinutes: 5 }),
      }),
    );

    expect(localTimes(slots).at(-1)).toBe("17:30");
  });

  it("allows a slot that ends exactly at closing time", () => {
    const slots = generateSlots(baseInput({ service: { durationMinutes: 15, bufferMinutes: 0 } }));
    const times = localTimes(slots);

    expect(times.at(-1)).toBe("17:45"); // 17:45 + 15 = 18:00
    expect(times).not.toContain("18:00");
  });

  it("excludes a slot that would end after closing time", () => {
    const slots = generateSlots(baseInput({ service: { durationMinutes: 16, bufferMinutes: 0 } }));

    // 17:45 + 16 = 18:01 is too late; 17:30 + 16 = 17:46 is the last that fits.
    expect(localTimes(slots).at(-1)).toBe("17:30");
  });

  it("supports a 24:00 closing time", () => {
    const slots = generateSlots(
      baseInput({
        workingHours: [hours(1, "23:00", "24:00")],
        service: { durationMinutes: 30, bufferMinutes: 0 },
      }),
    );

    expect(localTimes(slots)).toEqual(["23:00", "23:15", "23:30"]);
  });
});

describe("generateSlots: notice and horizon", () => {
  it("skips slots inside the minimum notice", () => {
    const atOpening = generateSlots(baseInput({ now: ist("2026-01-05", "09:00") }));
    expect(localTimes(atOpening)[0]).toBe("09:30");

    const oneMinuteLater = generateSlots(baseInput({ now: ist("2026-01-05", "09:01") }));
    expect(localTimes(oneMinuteLater)[0]).toBe("09:45");
  });

  it("includes a slot exactly at the minimum notice boundary", () => {
    const slots = generateSlots(baseInput({ now: ist("2026-01-05", "08:45") }));

    expect(localTimes(slots)[0]).toBe("09:15");
  });

  it("returns no slots when now is after closing", () => {
    expect(generateSlots(baseInput({ now: ist("2026-01-05", "19:00") }))).toEqual([]);
  });

  it("stops at the book-ahead horizon", () => {
    const slots = generateSlots(
      baseInput({
        // 09:00 IST the day before; the horizon is 09:00 IST on the 5th.
        now: new Date("2026-01-04T03:30:00Z"),
        settings: baseSettings({ minNoticeMinutes: 0, bookAheadDays: 1 }),
      }),
    );

    expect(localTimes(slots)).toEqual(["09:00"]);
  });

  it("returns no slots when the horizon is now", () => {
    const slots = generateSlots(
      baseInput({
        now: ist("2026-01-05", "10:00"),
        settings: baseSettings({ bookAheadDays: 0 }),
      }),
    );

    expect(slots).toEqual([]);
  });
});

describe("generateSlots: busy intervals", () => {
  it("excludes slots overlapping a busy interval, including the buffer", () => {
    const slots = generateSlots(
      baseInput({
        busy: [{ startsAt: ist("2026-01-05", "10:00"), endsAt: ist("2026-01-05", "11:00") }],
      }),
    );
    const times = localTimes(slots);

    expect(times).toContain("09:15"); // 09:15 + 35 = 09:50
    expect(times).not.toContain("09:30"); // 09:30 + 35 = 10:05
    expect(times).not.toContain("10:45");
    expect(times).toContain("11:00"); // busy ends at 11:00
  });

  it("allows a slot that ends exactly when a busy interval starts", () => {
    const slots = generateSlots(
      baseInput({
        busy: [{ startsAt: ist("2026-01-05", "09:35"), endsAt: ist("2026-01-05", "10:00") }],
      }),
    );
    const times = localTimes(slots);

    expect(times).toContain("09:00"); // 09:00 + 35 = 09:35
    expect(times).not.toContain("09:15"); // 09:15 + 35 = 09:50
  });

  it("accepts busy intervals as offset ISO strings, Date objects or a mix", () => {
    const asStrings = generateSlots(
      baseInput({
        busy: [{ startsAt: "2026-01-05T10:00:00+05:30", endsAt: "2026-01-05T11:00:00+05:30" }],
      }),
    );
    const asDates = generateSlots(
      baseInput({
        busy: [{ startsAt: ist("2026-01-05", "10:00"), endsAt: ist("2026-01-05", "11:00") }],
      }),
    );

    expect(asStrings.map((slot) => slot.toISOString())).toEqual(
      asDates.map((slot) => slot.toISOString()),
    );
  });
});

describe("generateSlots: slot grid", () => {
  it("aligns slots to the step grid from the shift opening", () => {
    const slots = generateSlots(
      baseInput({
        workingHours: [hours(1, "09:07", "10:07")],
        service: { durationMinutes: 10, bufferMinutes: 0 },
      }),
    );

    expect(localTimes(slots)).toEqual(["09:07", "09:22", "09:37", "09:52"]);
  });

  it("uses the configured step size", () => {
    const slots = generateSlots(
      baseInput({
        workingHours: [hours(1, "09:00", "10:00")],
        service: { durationMinutes: 10, bufferMinutes: 0 },
        settings: baseSettings({ slotStepMinutes: 20 }),
      }),
    );

    expect(localTimes(slots)).toEqual(["09:00", "09:20", "09:40"]);
  });
});

describe("generateSlots: time zone", () => {
  it("maps a wall time to the same UTC instant in January and July (Asia/Kolkata has no DST)", () => {
    const january = generateSlots(
      baseInput({
        from: "2026-01-05",
        to: "2026-01-05",
        workingHours: [hours(1, "09:00", "10:00")],
        service: { durationMinutes: 15, bufferMinutes: 0 },
      }),
    );
    const july = generateSlots(
      baseInput({
        from: "2026-07-05", // Sunday
        to: "2026-07-05",
        workingHours: [hours(0, "09:00", "10:00")],
        service: { durationMinutes: 15, bufferMinutes: 0 },
        now: new Date("2026-07-05T00:00:00Z"),
      }),
    );

    expect(january[0]?.toISOString()).toBe("2026-01-05T03:30:00.000Z");
    expect(july[0]?.toISOString()).toBe("2026-07-05T03:30:00.000Z");
  });
});

describe("generateSlots: malformed and empty input", () => {
  it("returns [] instead of throwing for missing input", () => {
    expect(generateSlots(undefined as unknown as GenerateSlotsInput)).toEqual([]);
    expect(generateSlots(null as unknown as GenerateSlotsInput)).toEqual([]);
  });

  const base = baseInput();
  const malformed: Array<[string, GenerateSlotsInput]> = [
    ["no working hours", { ...base, workingHours: [] }],
    ["invalid from date", { ...base, from: "05-01-2026" }],
    ["impossible date", { ...base, from: "2026-02-30" }],
    ["reversed range", { ...base, from: "2026-01-06", to: "2026-01-05" }],
    ["invalid now", { ...base, now: new Date("not a date") }],
    ["zero duration", { ...base, service: { durationMinutes: 0 } }],
    ["negative duration", { ...base, service: { durationMinutes: -30 } }],
    ["fractional duration", { ...base, service: { durationMinutes: 30.5 } }],
    ["negative buffer", { ...base, service: { durationMinutes: 30, bufferMinutes: -5 } }],
    ["zero step", { ...base, settings: baseSettings({ slotStepMinutes: 0 }) }],
    ["negative notice", { ...base, settings: baseSettings({ minNoticeMinutes: -1 }) }],
    ["negative horizon", { ...base, settings: baseSettings({ bookAheadDays: -1 }) }],
    ["unknown time zone", { ...base, settings: baseSettings({ timeZone: "Mars/Olympus" }) }],
    [
      "weekday out of range",
      {
        ...base,
        workingHours: [{ weekday: 7 as Weekday, opensAt: "09:00", closesAt: "18:00" }],
      },
    ],
    [
      "closing before opening",
      { ...base, workingHours: [{ weekday: 1, opensAt: "18:00", closesAt: "09:00" }] },
    ],
    [
      "unparseable time",
      { ...base, workingHours: [{ weekday: 1, opensAt: "9am", closesAt: "18:00" }] },
    ],
    [
      "special holiday without hours",
      { ...base, holidays: [{ date: "2026-01-05", isClosed: false }] },
    ],
    [
      "duplicate holiday dates",
      {
        ...base,
        holidays: [
          { date: "2026-01-05", isClosed: true },
          { date: "2026-01-05", isClosed: true },
        ],
      },
    ],
    [
      "zone-less busy instant",
      {
        ...base,
        busy: [{ startsAt: "2026-01-05T10:00:00", endsAt: "2026-01-05T11:00:00" }],
      },
    ],
    ["garbage busy instant", { ...base, busy: [{ startsAt: "soon", endsAt: "later" }] }],
    [
      "inverted time off",
      {
        ...base,
        timeOff: [{ startsAt: ist("2026-01-05", "14:00"), endsAt: ist("2026-01-05", "13:00") }],
      },
    ],
  ];

  it.each(malformed)("returns [] for %s", (_label, input) => {
    expect(generateSlots(input)).toEqual([]);
  });
});

describe("localTimeToInstant", () => {
  it("resolves a shop wall time to a UTC instant", () => {
    expect(localTimeToInstant("2026-12-21", "07:00", "Asia/Kolkata")?.toISOString()).toBe(
      "2026-12-21T01:30:00.000Z",
    );
    expect(localTimeToInstant("2026-12-21", "00:00", "Asia/Kolkata")?.toISOString()).toBe(
      "2026-12-20T18:30:00.000Z",
    );
  });

  it("accepts the PostgREST time shape (HH:MM:SS) like the SQL seed shape (HH:MM)", () => {
    // `select to_json('09:00'::time)` returns "09:00:00": working_hours rows
    // arrive with seconds over PostgREST, while seeds and tests write HH:MM.
    expect(localTimeToInstant("2026-12-21", "09:00:00", "Asia/Kolkata")?.toISOString()).toBe(
      localTimeToInstant("2026-12-21", "09:00", "Asia/Kolkata")?.toISOString(),
    );
    expect(localTimeToInstant("2026-12-21", "09:00:00", "Asia/Kolkata")?.toISOString()).toBe(
      "2026-12-21T03:30:00.000Z",
    );
    // A fractional second is part of Postgres `time` too; it must not reject
    // (the engine works in whole seconds, so the fraction is truncated).
    expect(
      localTimeToInstant("2026-12-21", "09:00:00.123456", "Asia/Kolkata")?.toISOString(),
    ).toBe("2026-12-21T03:30:00.000Z");
  });

  it("returns null for a malformed date, time or zone", () => {
    expect(localTimeToInstant("21-12-2026", "07:00", "Asia/Kolkata")).toBeNull();
    expect(localTimeToInstant("2026-12-21", "7am", "Asia/Kolkata")).toBeNull();
    expect(localTimeToInstant("2026-12-21", "25:00", "Asia/Kolkata")).toBeNull();
    expect(localTimeToInstant("2026-12-21", "07:60", "Asia/Kolkata")).toBeNull();
    expect(localTimeToInstant("2026-12-21", "07:00", "Mars/Olympus")).toBeNull();
  });
});
