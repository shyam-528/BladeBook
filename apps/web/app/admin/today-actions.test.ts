import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const todayService = vi.hoisted(() => ({
  changeAppointmentStatus: vi.fn(),
  createPhoneBooking: vi.fn(),
  manageWalkin: vi.fn(),
}));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-today", () => todayService);
vi.mock("next/cache", () => cache);

import { formatTimeInZone } from "@/lib/datetime";

import {
  appointmentStatusAction,
  phoneBookingAction,
  refreshTodayAction,
  walkinAction,
} from "./today-actions";
import { initialTodayActionState } from "./today-action-state";

const ACTOR = { staffId: "staff-owner", displayName: "Demo Owner", role: "owner" as const };
const APPOINTMENT_ID = "33333333-3333-4333-8333-333333333333";
const QUEUE_ID = "44444444-4444-4444-8444-444444444444";
const SERVICE_ID = "11111111-1111-4111-8111-111111111111";
const IDEMPOTENCY_KEY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(ACTOR);
  todayService.changeAppointmentStatus.mockResolvedValue({
    status: "ok",
    data: { appointmentId: APPOINTMENT_ID, outcome: "updated", status: "checked_in" },
  });
  todayService.createPhoneBooking.mockResolvedValue({
    status: "ok",
    data: {
      appointmentId: "h1",
      startsAt: "2026-12-21T09:00:00.000Z",
      staffId: "staff-barber",
      staffName: "Demo Barber A",
      pricePaise: 20000,
      durationMinutes: 30,
      customerName: "Test Customer 1",
      customerMobile: "+91 ••••• 9732",
    },
  });
  todayService.manageWalkin.mockResolvedValue({
    status: "ok",
    data: { entryId: QUEUE_ID, status: "called", outcome: "updated" },
  });
});

describe("appointmentStatusAction", () => {
  it("guards, calls the service and revalidates the board", async () => {
    const state = await appointmentStatusAction(
      initialTodayActionState,
      form({ appointmentId: APPOINTMENT_ID, action: "check_in" }),
    );

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("today");
    expect(todayService.changeAppointmentStatus).toHaveBeenCalledWith(ACTOR, {
      appointmentId: APPOINTMENT_ID,
      action: "check_in",
    });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/admin");
    expect(state).toEqual({ outcome: "success", code: "status_updated" });
  });

  it("reports a retry as already done", async () => {
    todayService.changeAppointmentStatus.mockResolvedValue({
      status: "ok",
      data: { appointmentId: APPOINTMENT_ID, outcome: "already", status: "checked_in" },
    });

    expect(
      await appointmentStatusAction(
        initialTodayActionState,
        form({ appointmentId: APPOINTMENT_ID, action: "check_in" }),
      ),
    ).toEqual({ outcome: "success", code: "status_already" });
  });

  it("rejects a missing id or unknown action before the service", async () => {
    expect(
      await appointmentStatusAction(
        initialTodayActionState,
        form({ appointmentId: APPOINTMENT_ID, action: "teleport" }),
      ),
    ).toEqual({ outcome: "error", code: "validation" });
    expect(
      await appointmentStatusAction(initialTodayActionState, form({ action: "check_in" })),
    ).toEqual({ outcome: "error", code: "validation" });
    expect(todayService.changeAppointmentStatus).not.toHaveBeenCalled();
  });

  it("maps a forbidden role to a readable error, not a raw service message", async () => {
    todayService.changeAppointmentStatus.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    expect(
      await appointmentStatusAction(
        initialTodayActionState,
        form({ appointmentId: APPOINTMENT_ID, action: "check_in" }),
      ),
    ).toEqual({ outcome: "error", code: "forbidden" });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("turns the no-show grace into a formatted time", async () => {
    todayService.changeAppointmentStatus.mockResolvedValue({
      status: "error",
      error: {
        code: "TOO_EARLY",
        message: "raw",
        status: 409,
        details: { notBefore: "2026-12-21T05:05:00.000Z" },
      },
    });

    expect(
      await appointmentStatusAction(
        initialTodayActionState,
        form({ appointmentId: APPOINTMENT_ID, action: "no_show" }),
      ),
    ).toEqual({
      outcome: "error",
      code: "too_early",
      values: { time: formatTimeInZone("2026-12-21T05:05:00.000Z", "Asia/Kolkata") },
    });
  });
});

describe("phoneBookingAction", () => {
  it("parses the form, calls the service and reports the booking", async () => {
    const state = await phoneBookingAction(
      initialTodayActionState,
      form({
        fullName: "Test Customer 1",
        mobile: "9538329732",
        serviceId: SERVICE_ID,
        staffId: "",
        date: "2026-12-21",
        time: "14:30",
        consentBookingMessages: "on",
        idempotencyKey: IDEMPOTENCY_KEY,
      }),
    );

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("today");
    expect(todayService.createPhoneBooking).toHaveBeenCalledWith(ACTOR, {
      fullName: "Test Customer 1",
      mobile: "9538329732",
      serviceId: SERVICE_ID,
      date: "2026-12-21",
      time: "14:30",
      consentBookingMessages: true,
      idempotencyKey: IDEMPOTENCY_KEY,
    });
    expect(state).toEqual({
      outcome: "success",
      code: "booking_created",
      values: {
        name: "Test Customer 1",
        time: formatTimeInZone("2026-12-21T09:00:00.000Z", "Asia/Kolkata"),
      },
    });
  });

  it("passes an explicit barber and no consent when the box is unticked", async () => {
    await phoneBookingAction(
      initialTodayActionState,
      form({
        fullName: "Test Customer 1",
        mobile: "9538329732",
        serviceId: SERVICE_ID,
        staffId: "22222222-2222-4222-8222-222222222222",
        date: "2026-12-21",
        time: "14:30",
      }),
    );

    expect(todayService.createPhoneBooking).toHaveBeenCalledWith(
      ACTOR,
      expect.objectContaining({
        staffId: "22222222-2222-4222-8222-222222222222",
        consentBookingMessages: false,
      }),
    );
  });

  it("maps a taken slot to the slot-taken message", async () => {
    todayService.createPhoneBooking.mockResolvedValue({
      status: "error",
      error: { code: "SLOT_TAKEN", message: "raw", status: 409 },
    });

    expect(
      await phoneBookingAction(
        initialTodayActionState,
        form({
          fullName: "A",
          mobile: "9538329732",
          serviceId: SERVICE_ID,
          date: "2026-12-21",
          time: "14:30",
        }),
      ),
    ).toEqual({ outcome: "error", code: "slot_taken" });
  });

  it("never reaches the service when the guard redirects", async () => {
    adminAuth.requireAdminArea.mockRejectedValue(new Error("redirect:/admin/login"));

    await expect(
      phoneBookingAction(
        initialTodayActionState,
        form({
          fullName: "A",
          mobile: "9538329732",
          serviceId: SERVICE_ID,
          date: "2026-12-21",
          time: "14:30",
        }),
      ),
    ).rejects.toThrow("redirect:/admin/login");
    expect(todayService.createPhoneBooking).not.toHaveBeenCalled();
  });
});

describe("walkinAction", () => {
  it("calls next through the service", async () => {
    const state = await walkinAction(initialTodayActionState, form({ action: "call_next" }));

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("today");
    expect(todayService.manageWalkin).toHaveBeenCalledWith(ACTOR, { action: "call_next" });
    expect(state).toEqual({ outcome: "success", code: "walkin_updated" });
  });

  it("passes the entry and an optional barber for a start", async () => {
    await walkinAction(
      initialTodayActionState,
      form({
        action: "start",
        entryId: QUEUE_ID,
        staffId: "22222222-2222-4222-8222-222222222222",
      }),
    );

    expect(todayService.manageWalkin).toHaveBeenCalledWith(ACTOR, {
      action: "start",
      entryId: QUEUE_ID,
      staffId: "22222222-2222-4222-8222-222222222222",
    });
  });

  it("rejects an unknown action and maps an empty queue", async () => {
    expect(await walkinAction(initialTodayActionState, form({ action: "dance" }))).toEqual({
      outcome: "error",
      code: "validation",
    });

    todayService.manageWalkin.mockResolvedValue({
      status: "error",
      error: { code: "QUEUE_EMPTY", message: "raw", status: 409 },
    });

    expect(await walkinAction(initialTodayActionState, form({ action: "call_next" }))).toEqual({
      outcome: "error",
      code: "queue_empty",
    });
  });
});

describe("refreshTodayAction", () => {
  it("guards and refreshes the current route", async () => {
    await refreshTodayAction();

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("today");
    expect(cache.refresh).toHaveBeenCalled();
  });
});
