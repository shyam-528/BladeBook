import { beforeEach, describe, expect, it, vi } from "vitest";

const adminAuth = vi.hoisted(() => ({ requireAdminArea: vi.fn() }));
const automations = vi.hoisted(() => ({
  sendTestAutomationMessage: vi.fn(),
  setAutomationEnabled: vi.fn(),
  updateAutomationTiming: vi.fn(),
}));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/admin/auth", () => adminAuth);
vi.mock("@/lib/server/admin-automations", () => automations);
vi.mock("next/cache", () => cache);

import {
  sendTestAutomationMessageAction,
  setAutomationEnabledAction,
  updateAutomationTimingAction,
} from "./automations-actions";
import { initialAutomationActionState } from "./automations-action-state";

const OWNER = { staffId: "staff-owner", displayName: "Owner", role: "owner" as const };
const RULE_ID = "11111111-1111-4111-8111-111111111111";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  adminAuth.requireAdminArea.mockResolvedValue(OWNER);
  automations.setAutomationEnabled.mockResolvedValue({
    status: "ok",
    data: { id: RULE_ID, code: "a1_booking_confirmation", isEnabled: false },
  });
  automations.updateAutomationTiming.mockResolvedValue({
    status: "ok",
    data: { code: "a2_day_before_reminder", timingOffsetMinutes: -720 },
  });
  automations.sendTestAutomationMessage.mockResolvedValue({
    status: "ok",
    data: {
      channel: "whatsapp",
      recipientMasked: "+91 ••••• 3210",
      templateCode: "a1_booking_confirmation",
    },
  });
});

describe("setAutomationEnabledAction", () => {
  it("guards first, then toggles and revalidates", async () => {
    const state = await setAutomationEnabledAction(
      initialAutomationActionState,
      form({ id: RULE_ID, isEnabled: "false" }),
    );

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("automations");
    expect(automations.setAutomationEnabled).toHaveBeenCalledWith(OWNER, {
      id: RULE_ID,
      isEnabled: false,
    });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/admin/automations");
    expect(state).toEqual({ outcome: "success", code: "disabled" });
  });

  it("never reaches the service when the guard redirects", async () => {
    adminAuth.requireAdminArea.mockRejectedValue(new Error("redirect:/admin/denied"));

    await expect(
      setAutomationEnabledAction(
        initialAutomationActionState,
        form({ id: RULE_ID, isEnabled: "true" }),
      ),
    ).rejects.toThrow("redirect:/admin/denied");
    expect(automations.setAutomationEnabled).not.toHaveBeenCalled();
  });

  it("rejects a missing or non-boolean switch value before the service", async () => {
    const missing = await setAutomationEnabledAction(
      initialAutomationActionState,
      form({ id: RULE_ID }),
    );
    const invalid = await setAutomationEnabledAction(
      initialAutomationActionState,
      form({ id: RULE_ID, isEnabled: "maybe" }),
    );

    expect(missing.outcome).toBe("error");
    expect(missing.fieldErrors?.isEnabled).toBeDefined();
    expect(invalid.outcome).toBe("error");
    expect(automations.setAutomationEnabled).not.toHaveBeenCalled();
  });

  it("maps a forbidden service result", async () => {
    automations.setAutomationEnabled.mockResolvedValue({
      status: "error",
      error: { code: "FORBIDDEN", message: "raw", status: 403 },
    });

    expect(
      await setAutomationEnabledAction(
        initialAutomationActionState,
        form({ id: RULE_ID, isEnabled: "true" }),
      ),
    ).toEqual({ outcome: "error", code: "forbidden" });
  });
});

describe("updateAutomationTimingAction", () => {
  it("guards first, then saves the offset and revalidates", async () => {
    const state = await updateAutomationTimingAction(
      initialAutomationActionState,
      form({ id: RULE_ID, offsetMinutes: "-720" }),
    );

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("automations");
    expect(automations.updateAutomationTiming).toHaveBeenCalledWith(OWNER, {
      id: RULE_ID,
      offsetMinutes: -720,
    });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/admin/automations");
    expect(state).toEqual({ outcome: "success", code: "timingSaved" });
  });

  it("rejects non-numeric timing with a field error", async () => {
    const state = await updateAutomationTimingAction(
      initialAutomationActionState,
      form({ id: RULE_ID, offsetMinutes: "half an hour" }),
    );

    expect(state.outcome).toBe("error");
    expect(state.fieldErrors?.offsetMinutes).toBeDefined();
    expect(automations.updateAutomationTiming).not.toHaveBeenCalled();
  });

  it("maps the service's bounds rejection", async () => {
    automations.updateAutomationTiming.mockResolvedValue({
      status: "error",
      error: { code: "VALIDATION_ERROR", message: "raw", status: 400 },
    });

    expect(
      await updateAutomationTimingAction(
        initialAutomationActionState,
        form({ id: RULE_ID, offsetMinutes: "-1" }),
      ),
    ).toEqual({ outcome: "error", code: "validation" });
  });
});

describe("sendTestAutomationMessageAction", () => {
  it("guards first and returns the masked recipient on success", async () => {
    const state = await sendTestAutomationMessageAction(
      initialAutomationActionState,
      form({ ruleId: RULE_ID }),
    );

    expect(adminAuth.requireAdminArea).toHaveBeenCalledWith("automations");
    expect(automations.sendTestAutomationMessage).toHaveBeenCalledWith(OWNER, { ruleId: RULE_ID });
    expect(state).toEqual({
      outcome: "success",
      code: "testSent",
      values: {
        recipient: "+91 ••••• 3210",
        channel: "whatsapp",
        template: "a1_booking_confirmation",
      },
    });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("never reaches the service when the guard redirects", async () => {
    adminAuth.requireAdminArea.mockRejectedValue(new Error("redirect:/admin/denied"));

    await expect(
      sendTestAutomationMessageAction(initialAutomationActionState, form({ ruleId: RULE_ID })),
    ).rejects.toThrow("redirect:/admin/denied");
    expect(automations.sendTestAutomationMessage).not.toHaveBeenCalled();
  });

  it("explains a missing staff contact", async () => {
    automations.sendTestAutomationMessage.mockResolvedValue({
      status: "error",
      error: { code: "STAFF_CONTACT_MISSING", message: "raw", status: 422 },
    });

    expect(
      await sendTestAutomationMessageAction(
        initialAutomationActionState,
        form({ ruleId: RULE_ID }),
      ),
    ).toEqual({ outcome: "error", code: "noContact" });
  });

  it("shows a channel failure instead of a fake success", async () => {
    automations.sendTestAutomationMessage.mockResolvedValue({
      status: "error",
      error: { code: "MESSAGE_CHANNEL_UNAVAILABLE", message: "raw", status: 503 },
    });

    expect(
      await sendTestAutomationMessageAction(
        initialAutomationActionState,
        form({ ruleId: RULE_ID }),
      ),
    ).toEqual({ outcome: "error", code: "channelUnavailable" });
  });

  it("carries the notifier reason of a failed send", async () => {
    automations.sendTestAutomationMessage.mockResolvedValue({
      status: "error",
      error: {
        code: "TEST_SEND_FAILED",
        message: "raw",
        status: 502,
        details: { code: "provider_rejected" },
      },
    });

    expect(
      await sendTestAutomationMessageAction(
        initialAutomationActionState,
        form({ ruleId: RULE_ID }),
      ),
    ).toEqual({ outcome: "error", code: "sendFailed", values: { reason: "provider_rejected" } });
  });

  it("rejects an invalid rule id before the service", async () => {
    const state = await sendTestAutomationMessageAction(
      initialAutomationActionState,
      form({ ruleId: "not-a-uuid" }),
    );

    expect(state.outcome).toBe("error");
    expect(automations.sendTestAutomationMessage).not.toHaveBeenCalled();
  });
});
