import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdminArea: vi.fn(),
  deskMoveOptions: vi.fn(),
  changeBookingAtDesk: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/admin/auth", () => mocks);
vi.mock("@/lib/server/bookings", () => mocks);
vi.mock("next/cache", () => mocks);

import { changeAtDeskAction, moveOptionsAction } from "./desk-actions";

const selection = {
  id: "30000000-0000-4000-8000-000000000001",
  staffId: "30000000-0000-4000-8000-000000000002",
  expectedStart: "2030-01-04T11:20:00+05:30",
};
const actor = { role: "receptionist", staffId: "verified-staff" };

describe("front desk actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdminArea.mockResolvedValue(actor);
  });

  it("guards reads and writes before validation", async () => {
    mocks.requireAdminArea.mockRejectedValue(new Error("sign in"));
    await expect(changeAtDeskAction({}, {})).rejects.toThrow("sign in");
    await expect(moveOptionsAction({}, "")).rejects.toThrow("sign in");
    expect(mocks.changeBookingAtDesk).not.toHaveBeenCalled();
    expect(mocks.deskMoveOptions).not.toHaveBeenCalled();
  });

  it("ignores submitted identity, price and chair overrides", async () => {
    const result = { outcome: "moved", startsAt: "2030-01-05T05:00:00.000Z" };
    mocks.changeBookingAtDesk.mockResolvedValue({ status: "ok", data: result });
    expect(
      await changeAtDeskAction(
        { ...selection, role: "owner", actorId: "untrusted" },
        { kind: "reschedule", startsAt: result.startsAt, pricePaise: 1, staffId: "other" },
      ),
    ).toEqual({ success: result });
    expect(mocks.requireAdminArea).toHaveBeenCalledWith("today");
    expect(mocks.changeBookingAtDesk).toHaveBeenCalledWith(actor, selection, {
      kind: "reschedule",
      startsAt: result.startsAt,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin");
  });

  it("rejects malformed dates and actions before writes", async () => {
    expect(
      await changeAtDeskAction(selection, { kind: "reschedule", startsAt: "tomorrow" }),
    ).toEqual({ error: "invalid" });
    expect(await changeAtDeskAction(selection, { kind: "delete" })).toEqual({ error: "invalid" });
    expect(await moveOptionsAction(selection, "2027-02-31")).toEqual({ error: "invalid" });
    expect(mocks.changeBookingAtDesk).not.toHaveBeenCalled();
    expect(mocks.deskMoveOptions).not.toHaveBeenCalled();
  });

  it.each([
    ["FORBIDDEN", "forbidden"],
    ["INVALID_TRANSITION", "stale"],
    ["RESCHEDULE_WINDOW_CLOSED", "window"],
    ["SLOT_TAKEN", "taken"],
    ["INTERNAL_ERROR", "unavailable"],
  ])("reports %s without private details", async (code, error) => {
    mocks.changeBookingAtDesk.mockResolvedValue({
      status: "error",
      error: { code, message: "internal details" },
    });
    expect(await changeAtDeskAction(selection, { kind: "cancel" })).toEqual({ error });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("preserves the empty state for a fully booked day", async () => {
    mocks.deskMoveOptions.mockResolvedValue({ status: "ok", data: [] });
    expect(await moveOptionsAction(selection, "2030-01-05")).toEqual({ slots: [] });
  });
});
