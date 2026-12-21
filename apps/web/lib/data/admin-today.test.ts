import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ createSupabaseAuthServerClient: vi.fn() }));

vi.mock("@/lib/supabase/auth-server", () => auth);

import {
  markAppointmentSource,
  updateAppointmentProgress,
  updateQueueEntryStatus,
} from "./admin-today";

const APPOINTMENT_ID = "33333333-3333-4333-8333-333333333333";
const NOW_ISO = "2026-12-21T05:00:00.000Z";

/** A PostgREST update chain: update().eq().in().select() awaited as a thenable. */
function updateChain(result: { data: unknown; error: unknown }) {
  const chain = {
    update: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    select: vi.fn(),
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };

  chain.update.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.in.mockReturnValue(chain);
  chain.select.mockReturnValue(chain);

  return chain;
}

/** The re-read after a lost race: select().eq().maybeSingle(). */
function readChain(result: { data: unknown; error: unknown }) {
  const chain = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };

  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);

  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("updateAppointmentProgress", () => {
  const input = {
    id: APPOINTMENT_ID,
    from: ["confirmed"] as const,
    to: "checked_in",
    nowIso: NOW_ISO,
    timestampColumn: "checked_in_at" as const,
  };

  it("writes the new status with its timestamp when the row is still in the expected status", async () => {
    const update = updateChain({ data: [{ id: APPOINTMENT_ID }], error: null });
    const from = vi.fn().mockReturnValue(update);
    auth.createSupabaseAuthServerClient.mockResolvedValue({ from });

    await expect(updateAppointmentProgress(input)).resolves.toBe("ok");

    expect(from).toHaveBeenCalledWith("appointments");
    expect(update.update).toHaveBeenCalledWith({
      status: "checked_in",
      checked_in_at: NOW_ISO,
    });
    expect(update.eq).toHaveBeenCalledWith("id", APPOINTMENT_ID);
    expect(update.in).toHaveBeenCalledWith("status", ["confirmed"]);
  });

  it("reports an idempotent retry when the row already has the target status", async () => {
    const update = updateChain({ data: [], error: null });
    const read = readChain({ data: { status: "checked_in" }, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValueOnce(update).mockReturnValueOnce(read),
    });

    await expect(updateAppointmentProgress(input)).resolves.toBe("already");
  });

  it("reports a lost race when the row moved to another status", async () => {
    const update = updateChain({ data: [], error: null });
    const read = readChain({ data: { status: "in_service" }, error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValueOnce(update).mockReturnValueOnce(read),
    });

    await expect(updateAppointmentProgress(input)).resolves.toBe("invalid");
  });

  it("reports a missing row and a database error", async () => {
    const update = updateChain({ data: [], error: null });
    const read = readChain({ data: null, error: null });
    const from = vi.fn().mockReturnValueOnce(update).mockReturnValueOnce(read);
    auth.createSupabaseAuthServerClient.mockResolvedValue({ from });

    await expect(updateAppointmentProgress(input)).resolves.toBe("not_found");

    vi.clearAllMocks();
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(updateChain({ data: null, error: { message: "boom" } })),
    });

    await expect(updateAppointmentProgress(input)).resolves.toBe("error");

    auth.createSupabaseAuthServerClient.mockResolvedValue(null);

    await expect(updateAppointmentProgress(input)).resolves.toBe("error");
  });
});

describe("updateQueueEntryStatus", () => {
  it("stamps the move and the assigned barber", async () => {
    const update = updateChain({ data: [{ id: "queue-1" }], error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(update),
    });

    await expect(
      updateQueueEntryStatus({
        id: "queue-1",
        from: ["waiting"],
        to: "called",
        nowIso: NOW_ISO,
        staffId: "staff-barber",
      }),
    ).resolves.toBe("ok");

    expect(update.update).toHaveBeenCalledWith({
      status: "called",
      called_at: NOW_ISO,
      staff_id: "staff-barber",
    });
  });

  it("stamps started_at when a service starts", async () => {
    const update = updateChain({ data: [{ id: "queue-1" }], error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(update),
    });

    await updateQueueEntryStatus({
      id: "queue-1",
      from: ["called"],
      to: "in_service",
      nowIso: NOW_ISO,
    });

    expect(update.update).toHaveBeenCalledWith({
      status: "in_service",
      started_at: NOW_ISO,
    });
  });
});

describe("markAppointmentSource", () => {
  it("only counts a held row that was actually updated", async () => {
    const update = updateChain({ data: [{ id: APPOINTMENT_ID }], error: null });
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(update),
    });

    await expect(markAppointmentSource(APPOINTMENT_ID, "phone")).resolves.toBe(true);
    expect(update.update).toHaveBeenCalledWith({ source: "phone" });
    expect(update.eq).toHaveBeenCalledWith("status", "held");
  });

  it("fails when the row is no longer held", async () => {
    auth.createSupabaseAuthServerClient.mockResolvedValue({
      from: vi.fn().mockReturnValue(updateChain({ data: [], error: null })),
    });

    await expect(markAppointmentSource(APPOINTMENT_ID, "phone")).resolves.toBe(false);
  });
});
