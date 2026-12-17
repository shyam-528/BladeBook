import { describe, expect, it } from "vitest";
import type { NotificationRequest } from "./notifier";
import { SMS_NOT_CONFIGURED, createUnconfiguredSmsNotifier } from "./sms";

const REQUEST: NotificationRequest = {
  channel: "sms",
  recipient: "+919876543210",
  templateCode: "a2_reminder",
  body: "Reminder: your appointment is tomorrow.",
  variables: {},
  idempotencyKey: "a2_reminder:appointment-1:2026-12-18",
};

describe("createUnconfiguredSmsNotifier", () => {
  it("declares no channel, so routing never picks SMS", () => {
    expect(createUnconfiguredSmsNotifier().channels).toEqual([]);
  });

  it("fails honestly with SMS_NOT_CONFIGURED instead of pretending", async () => {
    const result = await createUnconfiguredSmsNotifier().send(REQUEST);

    expect(result).toEqual(
      expect.objectContaining({
        status: "failed",
        retryable: false,
        code: "sms_not_configured",
      }),
    );
    expect(result.status === "failed" && result.error).toContain(SMS_NOT_CONFIGURED);
  });
});
