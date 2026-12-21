import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import {
  cancelAppointmentWithChangeNotices,
  confirmAppointmentWithConfirmation,
  rescheduleAppointmentWithChangeNotices,
} from "./booking";

function useRpc(rpc: unknown) {
  mocks.getSupabaseAdminClient.mockReturnValue({ rpc });
}

const APPOINTMENT_ID = "d0000000-0000-4000-8000-000000000071";
const CUSTOMER_ID = "d0000000-0000-4000-8000-000000000011";
const STAFF_ID = "d0000000-0000-4000-8000-000000000003";
const NOW_ISO = "2026-12-14T00:00:00.000Z";

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

describe("confirmAppointmentWithConfirmation", () => {
  it("calls the RPC with the appointment, customer and built links", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    useRpc(rpc);

    await expect(
      confirmAppointmentWithConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        nowIso: NOW_ISO,
        manageUrl: "http://localhost:3000/my-bookings",
        calendarLine: "Add to calendar: http://localhost:3000/x?token=t",
      }),
    ).resolves.toEqual({ status: "ok", data: true });

    expect(rpc).toHaveBeenCalledWith("confirm_booking_with_confirmation", {
      p_appointment_id: APPOINTMENT_ID,
      p_customer_id: CUSTOMER_ID,
      p_now: NOW_ISO,
      p_manage_url: "http://localhost:3000/my-bookings",
      p_calendar_line: "Add to calendar: http://localhost:3000/x?token=t",
    });
  });

  it("maps a lost race (false) and a database raise to false/error", async () => {
    useRpc(vi.fn().mockResolvedValue({ data: false, error: null }));

    await expect(
      confirmAppointmentWithConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        nowIso: NOW_ISO,
        manageUrl: "http://localhost:3000/my-bookings",
        calendarLine: "",
      }),
    ).resolves.toEqual({ status: "ok", data: false });

    // P0001 is the missing-rule raise inside the transaction: the whole
    // confirm rolled back, and the caller must see a plain failure.
    useRpc(vi.fn().mockResolvedValue({ data: null, error: { code: "P0001" } }));

    await expect(
      confirmAppointmentWithConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        nowIso: NOW_ISO,
        manageUrl: "http://localhost:3000/my-bookings",
        calendarLine: "",
      }),
    ).resolves.toEqual({ status: "error" });
  });

  it("fails without a client", async () => {
    mocks.getSupabaseAdminClient.mockReturnValue(null);

    await expect(
      confirmAppointmentWithConfirmation({
        appointmentId: APPOINTMENT_ID,
        customerId: CUSTOMER_ID,
        nowIso: NOW_ISO,
        manageUrl: "http://localhost:3000/my-bookings",
        calendarLine: "",
      }),
    ).resolves.toEqual({ status: "error" });
  });
});

describe("cancelAppointmentWithChangeNotices", () => {
  it("calls the RPC and maps true/false/error", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "P0001" } });
    useRpc(rpc);

    const input = {
      id: APPOINTMENT_ID,
      nowIso: NOW_ISO,
      cancelReason: "customer_cancelled",
      manageUrl: "http://localhost:3000/my-bookings",
      timeZone: "Asia/Kolkata",
    };

    await expect(cancelAppointmentWithChangeNotices(input)).resolves.toEqual({
      status: "ok",
      data: true,
    });
    await expect(cancelAppointmentWithChangeNotices(input)).resolves.toEqual({
      status: "ok",
      data: false,
    });
    await expect(cancelAppointmentWithChangeNotices(input)).resolves.toEqual({
      status: "error",
    });

    expect(rpc).toHaveBeenCalledWith("cancel_booking_with_change_notices", {
      p_appointment_id: APPOINTMENT_ID,
      p_now: NOW_ISO,
      p_cancel_reason: "customer_cancelled",
      p_manage_url: "http://localhost:3000/my-bookings",
      p_time_zone: "Asia/Kolkata",
    });
  });
});

describe("rescheduleAppointmentWithChangeNotices", () => {
  const input = {
    id: APPOINTMENT_ID,
    startsAt: "2026-12-14T05:00:00.000Z",
    blockedUntil: "2026-12-14T05:35:00.000Z",
    staffId: STAFF_ID,
    durationMinutes: 30,
    pricePaise: 20000,
    nowIso: NOW_ISO,
    manageUrl: "http://localhost:3000/my-bookings",
    timeZone: "Asia/Kolkata",
  };

  it("calls the RPC and maps ok/not_found", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: "ok", error: null })
      .mockResolvedValueOnce({ data: "not_found", error: null });
    useRpc(rpc);

    await expect(rescheduleAppointmentWithChangeNotices(input)).resolves.toEqual({
      status: "ok",
      data: "ok",
    });
    await expect(rescheduleAppointmentWithChangeNotices(input)).resolves.toEqual({
      status: "ok",
      data: "not_found",
    });

    expect(rpc).toHaveBeenCalledWith("reschedule_booking_with_change_notices", {
      p_appointment_id: APPOINTMENT_ID,
      p_now: NOW_ISO,
      p_starts_at: input.startsAt,
      p_blocked_until: input.blockedUntil,
      p_staff_id: STAFF_ID,
      p_duration_minutes: 30,
      p_price_paise: 20000,
      p_manage_url: "http://localhost:3000/my-bookings",
      p_time_zone: "Asia/Kolkata",
    });
  });

  it("maps the exclusion constraint (23P01) to conflict and anything else to error", async () => {
    useRpc(vi.fn().mockResolvedValue({ data: null, error: { code: "23P01" } }));

    await expect(rescheduleAppointmentWithChangeNotices(input)).resolves.toEqual({
      status: "ok",
      data: "conflict",
    });

    useRpc(vi.fn().mockResolvedValue({ data: null, error: { code: "P0001" } }));

    await expect(rescheduleAppointmentWithChangeNotices(input)).resolves.toEqual({
      status: "error",
    });
  });
});
