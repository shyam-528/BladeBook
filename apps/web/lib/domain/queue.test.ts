import { describe, expect, it } from "vitest";
import {
  isActiveQueueStatus,
  isYouAreNext,
  queueEntryAhead,
  queuePosition,
  queueTicket,
  scheduleQueue,
  type QueueEntry,
  type QueueStaff,
} from "./queue";

const NOW = new Date("2026-12-14T10:00:00.000Z");
const BARBER_A = "barber-a";
const BARBER_B = "barber-b";

function shift(startsAt: string, endsAt: string) {
  return { startsAt, endsAt };
}

function staffA(busy: { startsAt: string; endsAt: string }[] = []): QueueStaff {
  return {
    staffId: BARBER_A,
    shifts: [shift("2026-12-14T09:00:00.000Z", "2026-12-14T18:00:00.000Z")],
    busy,
  };
}

function entry(overrides: Partial<QueueEntry> & Pick<QueueEntry, "id" | "joinedAt">): QueueEntry {
  return {
    status: "waiting",
    service: { durationMinutes: 20, bufferMinutes: 5 },
    staffId: null,
    ...overrides,
  };
}

const SERVICE = { durationMinutes: 30, bufferMinutes: 5 };

describe("scheduleQueue estimates", () => {
  it("starts a walk-in immediately when a barber is free", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [staffA()],
      newEntry: { service: SERVICE },
    });

    expect(schedule).not.toBeNull();
    expect(schedule?.open).toBe(true);
    expect(schedule?.next).toEqual({
      staffId: BARBER_A,
      startsAt: "2026-12-14T10:00:00.000Z",
      waitMinutes: 0,
    });
  });

  it("waits for the person already in the chair", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [staffA()],
      entries: [
        entry({
          id: "a",
          joinedAt: "2026-12-14T09:50:00.000Z",
          status: "in_service",
          startedAt: "2026-12-14T09:50:00.000Z",
          service: { durationMinutes: 20, bufferMinutes: 5 },
        }),
      ],
      newEntry: { service: SERVICE },
    });

    expect(schedule?.next).toEqual({
      staffId: BARBER_A,
      startsAt: "2026-12-14T10:15:00.000Z",
      waitMinutes: 15,
    });
  });

  it("never pushes a booked appointment back: the walk-in uses the gap after it", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [
        staffA([{ startsAt: "2026-12-14T10:30:00.000Z", endsAt: "2026-12-14T11:05:00.000Z" }]),
      ],
      newEntry: { service: SERVICE },
    });

    // 10:00-10:30 is 30 minutes, too short for 30 + 5; the next gap starts at 11:05.
    expect(schedule?.next).toEqual({
      staffId: BARBER_A,
      startsAt: "2026-12-14T11:05:00.000Z",
      waitMinutes: 65,
    });
  });

  it("uses the gap before a later booking when the service fits", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [
        staffA([{ startsAt: "2026-12-14T11:00:00.000Z", endsAt: "2026-12-14T11:35:00.000Z" }]),
      ],
      newEntry: { service: SERVICE },
    });

    expect(schedule?.next?.startsAt).toBe("2026-12-14T10:00:00.000Z");
  });

  it("ignores a gap that spans a break between shifts", () => {
    const staff: QueueStaff = {
      staffId: BARBER_A,
      shifts: [
        shift("2026-12-14T09:00:00.000Z", "2026-12-14T13:00:00.000Z"),
        shift("2026-12-14T14:00:00.000Z", "2026-12-14T18:00:00.000Z"),
      ],
    };

    const schedule = scheduleQueue({
      now: new Date("2026-12-14T12:45:00.000Z"),
      staff: [staff],
      newEntry: { service: { durationMinutes: 30, bufferMinutes: 0 } },
    });

    expect(schedule?.next?.startsAt).toBe("2026-12-14T14:00:00.000Z");
  });

  it("places earlier waiting walk-ins first, in join order", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [staffA()],
      entries: [
        entry({
          id: "first",
          joinedAt: "2026-12-14T09:55:00.000Z",
          service: { durationMinutes: 20, bufferMinutes: 0 },
        }),
        entry({
          id: "second",
          joinedAt: "2026-12-14T09:56:00.000Z",
          service: { durationMinutes: 20, bufferMinutes: 0 },
        }),
      ],
      newEntry: { service: { durationMinutes: 30, bufferMinutes: 0 } },
    });

    expect(schedule?.projected.map((row) => [row.entryId, row.startsAt])).toEqual([
      ["first", "2026-12-14T10:00:00.000Z"],
      ["second", "2026-12-14T10:20:00.000Z"],
    ]);
    expect(schedule?.next?.startsAt).toBe("2026-12-14T10:40:00.000Z");
    expect(schedule?.next?.waitMinutes).toBe(40);
  });

  it("uses the buffer after every walk-in", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [staffA()],
      entries: [
        entry({
          id: "first",
          joinedAt: "2026-12-14T09:55:00.000Z",
          service: { durationMinutes: 20, bufferMinutes: 5 },
        }),
      ],
      newEntry: { service: { durationMinutes: 20, bufferMinutes: 5 } },
    });

    expect(schedule?.next?.startsAt).toBe("2026-12-14T10:25:00.000Z");
  });

  it("uses another barber for any-barber when one is busy", () => {
    const barberB: QueueStaff = {
      staffId: BARBER_B,
      shifts: [shift("2026-12-14T09:00:00.000Z", "2026-12-14T18:00:00.000Z")],
    };

    const schedule = scheduleQueue({
      now: NOW,
      staff: [
        staffA([{ startsAt: "2026-12-14T10:00:00.000Z", endsAt: "2026-12-14T11:00:00.000Z" }]),
        barberB,
      ],
      newEntry: { service: SERVICE },
    });

    expect(schedule?.next).toEqual({
      staffId: BARBER_B,
      startsAt: "2026-12-14T10:00:00.000Z",
      waitMinutes: 0,
    });
  });

  it("honours a barber preference even when another barber is free", () => {
    const barberB: QueueStaff = {
      staffId: BARBER_B,
      shifts: [shift("2026-12-14T09:00:00.000Z", "2026-12-14T18:00:00.000Z")],
    };

    const schedule = scheduleQueue({
      now: NOW,
      staff: [
        staffA([{ startsAt: "2026-12-14T10:00:00.000Z", endsAt: "2026-12-14T11:00:00.000Z" }]),
        barberB,
      ],
      newEntry: { service: SERVICE, staffId: BARBER_A },
    });

    expect(schedule?.next?.staffId).toBe(BARBER_A);
    expect(schedule?.next?.startsAt).toBe("2026-12-14T11:00:00.000Z");
  });

  it("only uses a barber who performs the requested service", () => {
    const serviceId = "d0000000-0000-4000-8000-000000000021";
    const barberB: QueueStaff = {
      staffId: BARBER_B,
      shifts: [shift("2026-12-14T09:00:00.000Z", "2026-12-14T18:00:00.000Z")],
      serviceIds: [],
    };

    const schedule = scheduleQueue({
      now: NOW,
      staff: [{ ...staffA(), serviceIds: [serviceId] }, barberB],
      newEntry: { service: { ...SERVICE, serviceId } },
    });

    expect(schedule?.next?.staffId).toBe(BARBER_A);
  });

  it("returns unknown when no barber performs the requested service", () => {
    const serviceId = "d0000000-0000-4000-8000-000000000021";

    const schedule = scheduleQueue({
      now: NOW,
      staff: [{ ...staffA(), serviceIds: [] }],
      newEntry: { service: { ...SERVICE, serviceId } },
    });

    expect(schedule?.next).toBeNull();
  });

  it("returns unknown, not a fake number, when the shop is closed", () => {
    const staff: QueueStaff = {
      staffId: BARBER_A,
      shifts: [shift("2026-12-14T12:00:00.000Z", "2026-12-14T18:00:00.000Z")],
    };

    const schedule = scheduleQueue({
      now: NOW,
      staff: [staff],
      newEntry: { service: SERVICE },
    });

    expect(schedule?.open).toBe(false);
    expect(schedule?.next).toBeNull();
  });

  it("returns unknown when the shift ends before the service fits", () => {
    const staff: QueueStaff = {
      staffId: BARBER_A,
      shifts: [shift("2026-12-14T09:00:00.000Z", "2026-12-14T10:20:00.000Z")],
    };

    const schedule = scheduleQueue({
      now: NOW,
      staff: [staff],
      newEntry: { service: { durationMinutes: 30, bufferMinutes: 0 } },
    });

    expect(schedule?.open).toBe(true);
    expect(schedule?.next).toBeNull();
  });

  it("respects the look-ahead horizon", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [staffA()],
      newEntry: { service: { durationMinutes: 60, bufferMinutes: 0 } },
      horizonMinutes: 30,
    });

    expect(schedule?.next).toBeNull();
  });

  it("is deterministic across barbers on a tie", () => {
    const barberB: QueueStaff = {
      staffId: BARBER_B,
      shifts: [shift("2026-12-14T09:00:00.000Z", "2026-12-14T18:00:00.000Z")],
    };

    const schedule = scheduleQueue({
      now: NOW,
      staff: [barberB, staffA()],
      newEntry: { service: SERVICE },
    });

    expect(schedule?.next?.staffId).toBe(BARBER_A);
  });

  it("skips completed, cancelled and no-show entries", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [staffA()],
      entries: [
        entry({ id: "done", joinedAt: "2026-12-14T09:00:00.000Z", status: "completed" }),
        entry({ id: "gone", joinedAt: "2026-12-14T09:01:00.000Z", status: "cancelled" }),
        entry({ id: "missed", joinedAt: "2026-12-14T09:02:00.000Z", status: "no_show" }),
      ],
      newEntry: { service: SERVICE },
    });

    expect(schedule?.projected).toEqual([]);
    expect(schedule?.next?.startsAt).toBe("2026-12-14T10:00:00.000Z");
  });

  it("treats an in-service entry without a start as starting now", () => {
    const schedule = scheduleQueue({
      now: NOW,
      staff: [staffA()],
      entries: [
        entry({
          id: "serving",
          joinedAt: "2026-12-14T09:50:00.000Z",
          status: "in_service",
          service: { durationMinutes: 20, bufferMinutes: 0 },
        }),
      ],
      newEntry: { service: { durationMinutes: 10, bufferMinutes: 0 } },
    });

    expect(schedule?.serving[0]).toEqual({
      entryId: "serving",
      staffId: null,
      startedAt: "2026-12-14T10:00:00.000Z",
    });
    expect(schedule?.next?.startsAt).toBe("2026-12-14T10:20:00.000Z");
  });

  it("fails closed on malformed input", () => {
    expect(
      scheduleQueue({
        now: NOW,
        staff: [{ staffId: BARBER_A, shifts: [{ startsAt: "not-a-date", endsAt: "x" }] }],
        newEntry: { service: SERVICE },
      }),
    ).toBeNull();

    expect(
      scheduleQueue({
        now: NOW,
        staff: [staffA()],
        entries: [
          entry({
            id: "bad",
            joinedAt: "2026-12-14T09:00:00.000Z",
            service: { durationMinutes: 0 },
          }),
        ],
      }),
    ).toBeNull();
  });
});

describe("queue positions", () => {
  const entries: QueueEntry[] = [
    entry({
      id: "serving",
      joinedAt: "2026-12-14T09:00:00.000Z",
      status: "in_service",
      startedAt: "2026-12-14T09:50:00.000Z",
    }),
    entry({ id: "next", joinedAt: "2026-12-14T09:05:00.000Z" }),
    entry({ id: "done", joinedAt: "2026-12-14T09:10:00.000Z", status: "completed" }),
    entry({ id: "last", joinedAt: "2026-12-14T09:15:00.000Z" }),
    entry({ id: "cancelled", joinedAt: "2026-12-14T09:20:00.000Z", status: "cancelled" }),
  ];

  it("counts active entries and skips finished ones", () => {
    expect(queuePosition(entries, "serving")).toBe(1);
    expect(queuePosition(entries, "next")).toBe(2);
    expect(queuePosition(entries, "done")).toBeNull();
    expect(queuePosition(entries, "last")).toBe(3);
    expect(queuePosition(entries, "cancelled")).toBeNull();
    expect(queuePosition(entries, "unknown")).toBeNull();
  });

  it("breaks a joined-at tie by id", () => {
    const sameTime = [
      entry({ id: "b", joinedAt: "2026-12-14T09:00:00.000Z" }),
      entry({ id: "a", joinedAt: "2026-12-14T09:00:00.000Z" }),
    ];

    expect(queuePosition(sameTime, "a")).toBe(1);
    expect(queuePosition(sameTime, "b")).toBe(2);
  });

  it("names the active entry immediately ahead with the same ordering", () => {
    expect(queueEntryAhead(entries, "serving")).toBeNull();
    expect(queueEntryAhead(entries, "next")).toBe("serving");
    // `done` and `cancelled` are skipped: `last` is behind `next`.
    expect(queueEntryAhead(entries, "last")).toBe("next");
    expect(queueEntryAhead(entries, "unknown")).toBeNull();
  });

  it("classifies active statuses", () => {
    expect(isActiveQueueStatus("waiting")).toBe(true);
    expect(isActiveQueueStatus("called")).toBe(true);
    expect(isActiveQueueStatus("in_service")).toBe(true);
    expect(isActiveQueueStatus("completed")).toBe(false);
    expect(isActiveQueueStatus("cancelled")).toBe(false);
    expect(isActiveQueueStatus("no_show")).toBe(false);
  });
});

describe("isYouAreNext", () => {
  const entries: QueueEntry[] = [
    entry({
      id: "serving",
      joinedAt: "2026-12-14T09:00:00.000Z",
      status: "in_service",
      startedAt: "2026-12-14T09:50:00.000Z",
    }),
    entry({ id: "next", joinedAt: "2026-12-14T09:05:00.000Z" }),
    entry({ id: "third", joinedAt: "2026-12-14T09:10:00.000Z" }),
  ];

  it("fires with exactly one person ahead and an available barber", () => {
    expect(isYouAreNext({ entryId: "next", entries, availableStaffIds: [BARBER_A] })).toBe(true);
  });

  it("does not fire with two people ahead", () => {
    expect(isYouAreNext({ entryId: "third", entries, availableStaffIds: [BARBER_A] })).toBe(false);
  });

  it("does not fire without a free barber", () => {
    expect(isYouAreNext({ entryId: "next", entries, availableStaffIds: [] })).toBe(false);
  });

  it("requires the preferred barber to be the available one", () => {
    const preferred = entries.map((row) =>
      row.id === "next" ? { ...row, staffId: BARBER_A } : row,
    );

    expect(
      isYouAreNext({ entryId: "next", entries: preferred, availableStaffIds: [BARBER_B] }),
    ).toBe(false);
    expect(
      isYouAreNext({ entryId: "next", entries: preferred, availableStaffIds: [BARBER_A] }),
    ).toBe(true);
  });

  it("does not fire for an entry that was already called", () => {
    const called = entries.map((row) =>
      row.id === "next" ? { ...row, status: "called" as const } : row,
    );

    expect(isYouAreNext({ entryId: "next", entries: called, availableStaffIds: [BARBER_A] })).toBe(
      false,
    );
  });

  it("does not fire when the entry is first in line", () => {
    const single = [entry({ id: "only", joinedAt: "2026-12-14T09:00:00.000Z" })];

    expect(isYouAreNext({ entryId: "only", entries: single, availableStaffIds: [BARBER_A] })).toBe(
      false,
    );
  });
});

describe("queueTicket", () => {
  it("returns a short, stable, uppercase label", () => {
    expect(queueTicket("a1b2c3d4-0000-4000-8000-000000000001")).toBe("A1B2C3");
    expect(queueTicket("a1b2c3d4-0000-4000-8000-000000000001")).toBe("A1B2C3");
  });

  it("pads a short value and never throws on empty input", () => {
    expect(queueTicket("abc")).toBe("ABC000");
    expect(queueTicket("")).toBe("000000");
  });
});
