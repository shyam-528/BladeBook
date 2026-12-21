import { describe, expect, it } from "vitest";

import {
  canActOnAppointment,
  canCreatePhoneBooking,
  canManageWalkinQueue,
  canViewAllBarbers,
  dayWindow,
  decideAppointmentAction,
  decideWalkinAction,
  maskMobile,
  needsAttention,
  zonedWallTimeToInstant,
  type AppointmentAction,
  type AppointmentStatus,
} from "./today";
import type { StaffRole } from "./roles";

const ROLES: StaffRole[] = ["owner", "receptionist", "barber"];

describe("role matrix", () => {
  it("lets owner and receptionist see every barber column, barber only their own", () => {
    expect(canViewAllBarbers("owner")).toBe(true);
    expect(canViewAllBarbers("receptionist")).toBe(true);
    expect(canViewAllBarbers("barber")).toBe(false);
  });

  it("keeps phone bookings and walk-in management for the front desk", () => {
    for (const role of ROLES) {
      const frontDesk = role !== "barber";

      expect(canCreatePhoneBooking(role)).toBe(frontDesk);
      expect(canManageWalkinQueue(role)).toBe(frontDesk);
    }
  });

  it("lets a barber act only on their own chair", () => {
    expect(canActOnAppointment("owner", "staff-1", "staff-2")).toBe(true);
    expect(canActOnAppointment("receptionist", "staff-1", "staff-2")).toBe(true);
    expect(canActOnAppointment("barber", "staff-1", "staff-1")).toBe(true);
    expect(canActOnAppointment("barber", "staff-1", "staff-2")).toBe(false);
  });
});

describe("decideAppointmentAction", () => {
  const now = new Date("2026-12-21T10:00:00.000Z");
  const base = {
    role: "owner" as StaffRole,
    actorStaffId: "staff-owner",
    appointmentStaffId: "staff-barber",
    startsAt: "2026-12-21T09:30:00.000Z",
    now,
  };

  const allowed: [AppointmentAction, AppointmentStatus][] = [
    ["check_in", "confirmed"],
    ["start", "checked_in"],
    ["complete", "in_service"],
    ["no_show", "confirmed"],
    ["no_show", "checked_in"],
  ];

  it.each(allowed)("allows %s from %s", (action, currentStatus) => {
    expect(
      decideAppointmentAction({ ...base, action, currentStatus, role: "receptionist" }),
    ).toEqual({
      outcome: "ok",
      to:
        action === "check_in"
          ? "checked_in"
          : action === "start"
            ? "in_service"
            : action === "complete"
              ? "completed"
              : "no_show",
    });
  });

  it("applies the matrix to every role and action", () => {
    for (const [action, currentStatus] of allowed) {
      for (const role of ROLES) {
        const own = decideAppointmentAction({
          ...base,
          action,
          currentStatus,
          role,
          actorStaffId: "staff-barber",
          appointmentStaffId: "staff-barber",
        });
        const other = decideAppointmentAction({
          ...base,
          action,
          currentStatus,
          role,
          actorStaffId: "staff-other",
          appointmentStaffId: "staff-barber",
        });

        expect(own.outcome).toBe("ok");
        expect(other.outcome).toBe(role === "barber" ? "denied" : "ok");
      }
    }
  });

  it("treats a retry of the same action as already done", () => {
    expect(
      decideAppointmentAction({ ...base, action: "check_in", currentStatus: "checked_in" }),
    ).toEqual({ outcome: "already", to: "checked_in" });
  });

  it("rejects a transition the status flow does not allow", () => {
    expect(
      decideAppointmentAction({ ...base, action: "complete", currentStatus: "confirmed" }),
    ).toEqual({ outcome: "invalid", current: "confirmed" });
    expect(
      decideAppointmentAction({ ...base, action: "start", currentStatus: "completed" }),
    ).toEqual({ outcome: "invalid", current: "completed" });
  });

  it("denies a barber another barber's appointment before looking at the status", () => {
    expect(
      decideAppointmentAction({
        ...base,
        action: "check_in",
        currentStatus: "confirmed",
        role: "barber",
        actorStaffId: "staff-barber-b",
        appointmentStaffId: "staff-barber",
      }),
    ).toEqual({ outcome: "denied" });
  });

  it("lets a barber act on their own appointment", () => {
    expect(
      decideAppointmentAction({
        ...base,
        action: "start",
        currentStatus: "checked_in",
        role: "barber",
        actorStaffId: "staff-barber",
      }),
    ).toEqual({ outcome: "ok", to: "in_service" });
  });

  it("refuses a no-show inside the grace window and names when it opens", () => {
    const decision = decideAppointmentAction({
      ...base,
      action: "no_show",
      currentStatus: "confirmed",
      startsAt: "2026-12-21T09:55:00.000Z",
      now: new Date("2026-12-21T10:00:00.000Z"),
    });

    expect(decision).toEqual({
      outcome: "too_early",
      notBefore: "2026-12-21T10:05:00.000Z",
    });
  });

  it("allows a no-show exactly at the end of the grace window", () => {
    expect(
      decideAppointmentAction({
        ...base,
        action: "no_show",
        currentStatus: "confirmed",
        startsAt: "2026-12-21T09:50:00.000Z",
        now: new Date("2026-12-21T10:00:00.000Z"),
      }),
    ).toEqual({ outcome: "ok", to: "no_show" });
  });
});

describe("needsAttention", () => {
  const now = new Date("2026-12-21T10:00:00.000Z");

  it("flags a confirmed appointment past its grace", () => {
    expect(needsAttention({ status: "confirmed", startsAt: "2026-12-21T09:50:00.000Z", now })).toBe(
      true,
    );
    expect(needsAttention({ status: "confirmed", startsAt: "2026-12-21T09:55:00.000Z", now })).toBe(
      false,
    );
  });

  it("never flags an appointment that already moved on", () => {
    expect(
      needsAttention({ status: "checked_in", startsAt: "2026-12-21T09:00:00.000Z", now }),
    ).toBe(false);
  });
});

describe("decideWalkinAction", () => {
  it("allows the documented walk-in moves", () => {
    expect(decideWalkinAction("start", "waiting")).toMatchObject({
      outcome: "ok",
      to: "in_service",
    });
    expect(decideWalkinAction("start", "called")).toMatchObject({
      outcome: "ok",
      to: "in_service",
    });
    expect(decideWalkinAction("complete", "in_service")).toMatchObject({
      outcome: "ok",
      to: "completed",
    });
    expect(decideWalkinAction("remove", "waiting")).toMatchObject({
      outcome: "ok",
      to: "cancelled",
    });
    expect(decideWalkinAction("no_show", "called")).toMatchObject({ outcome: "ok", to: "no_show" });
  });

  it("is idempotent for a retry", () => {
    expect(decideWalkinAction("complete", "completed")).toEqual({
      outcome: "already",
      to: "completed",
    });
  });

  it("rejects impossible moves", () => {
    expect(decideWalkinAction("complete", "waiting")).toEqual({
      outcome: "invalid",
      current: "waiting",
    });
    expect(decideWalkinAction("start", "completed")).toEqual({
      outcome: "invalid",
      current: "completed",
    });
  });
});

describe("display helpers", () => {
  it("masks a mobile down to the last four digits", () => {
    expect(maskMobile("+919538329732")).toBe("+91 ••••• 9732");
    expect(maskMobile("")).toBe("•••••");
  });

  it("turns a shop-local day into its UTC range", () => {
    expect(dayWindow("2026-12-21")).toEqual({
      dateKey: "2026-12-21",
      startsAt: "2026-12-20T18:30:00.000Z",
      endsAt: "2026-12-21T18:30:00.000Z",
    });
  });

  it("rejects an impossible day", () => {
    expect(dayWindow("2026-02-30")).toBeNull();
    expect(dayWindow("not-a-date")).toBeNull();
  });

  it("resolves a wall time in the shop zone to an instant", () => {
    expect(zonedWallTimeToInstant("2026-12-21", "14:30")).toBe(
      Date.parse("2026-12-21T09:00:00.000Z"),
    );
    expect(zonedWallTimeToInstant("2026-12-21", "24:00")).toBeNull();
    expect(zonedWallTimeToInstant("2026-12-21", "9:00")).toBeNull();
  });
});
