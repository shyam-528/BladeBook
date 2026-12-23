import { describe, expect, it } from "vitest";
import {
  isStopKeyword,
  isWithinServiceWindow,
  normalizeKeywordText,
  parseBotInput,
  parseWhatsAppEvent,
  whatsappPhoneHash,
} from "./whatsapp-inbound";

const MESSAGE = {
  from: "919876543210",
  id: "wamid.INBOUND1",
  timestamp: "1766000000",
  type: "text",
  text: { body: "Menu" },
};

const STATUS = {
  id: "wamid.OUTBOUND1",
  status: "delivered",
  timestamp: "1766000100",
  recipient_id: "919876543210",
  conversation: { id: "conversation-1" },
};

const PREFERENCE = {
  wa_id: "919876543210",
  category: "marketing_messages",
  value: "stop",
  detail: "User requested to stop marketing messages",
  timestamp: 1766000200,
};

function payload(value: Record<string, unknown>) {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "waba-1", changes: [{ field: "messages", value }] }],
  };
}

describe("parseWhatsAppEvent", () => {
  it("reads messages, statuses and marketing preferences", () => {
    const parsed = parseWhatsAppEvent(
      payload({
        messaging_product: "whatsapp",
        metadata: { display_phone_number: "15550783881", phone_number_id: "1" },
        contacts: [{ profile: { name: "Asha" }, wa_id: "919876543210" }],
        messages: [MESSAGE],
        statuses: [STATUS],
        user_preferences: [PREFERENCE],
      }),
    );

    expect(parsed.object).toBe("whatsapp_business_account");
    expect(parsed.messages).toEqual([
      {
        id: "wamid.INBOUND1",
        from: "919876543210",
        timestamp: 1766000000,
        type: "text",
        text: "Menu",
        profileName: "Asha",
      },
    ]);
    expect(parsed.statuses).toEqual([
      {
        id: "wamid.OUTBOUND1",
        status: "delivered",
        timestamp: 1766000100,
        recipientId: "919876543210",
        errorCode: null,
      },
    ]);
    expect(parsed.userPreferences).toEqual([
      {
        waId: "919876543210",
        category: "marketing_messages",
        value: "stop",
        detail: "User requested to stop marketing messages",
        timestamp: 1766000200,
      },
    ]);
  });

  it("keeps a non-text message without a body", () => {
    const parsed = parseWhatsAppEvent(
      payload({ messages: [{ ...MESSAGE, type: "image", text: undefined }] }),
    );

    expect(parsed.messages[0]).toEqual(expect.objectContaining({ type: "image", text: null }));
  });

  it("reads the first provider error code of a failed status", () => {
    const parsed = parseWhatsAppEvent(
      payload({
        statuses: [
          {
            ...STATUS,
            status: "failed",
            errors: [{ code: 131050, title: "recipient stopped marketing" }],
          },
        ],
      }),
    );

    expect(parsed.statuses[0]?.errorCode).toBe("131050");
  });

  it("skips malformed entries instead of guessing", () => {
    const parsed = parseWhatsAppEvent({
      object: "whatsapp_business_account",
      entry: [
        null,
        "nope",
        {
          changes: [
            null,
            { field: "messages", value: { messages: [{ id: "no-from" }, null] } },
            { field: "messages", value: { statuses: [{ status: "read" }] } },
          ],
        },
      ],
    });

    expect(parsed.messages).toEqual([]);
    expect(parsed.statuses).toEqual([]);
  });

  it("returns an empty result for a non-object payload", () => {
    expect(parseWhatsAppEvent(null)).toEqual({
      object: null,
      messages: [],
      statuses: [],
      userPreferences: [],
    });
  });
});

describe("keywords", () => {
  it("normalises case, punctuation and hyphens", () => {
    expect(normalizeKeywordText("  Cancel-Marketing! ")).toBe("CANCEL MARKETING");
  });

  it("recognises the documented marketing opt-out words", () => {
    for (const text of ["STOP", "stop.", "Unsubscribe", "CANCEL-MARKETING", "opt out"]) {
      expect(isStopKeyword(text)).toBe(true);
    }
  });

  it("does not treat a booking CANCEL as a marketing stop", () => {
    expect(isStopKeyword("CANCEL")).toBe(false);
    expect(isStopKeyword("CANCEL BOOKING")).toBe(false);
  });

  it("parses numbers, dates and menu keywords", () => {
    expect(parseBotInput("1")).toEqual({ kind: "number", value: 1 });
    expect(parseBotInput("2026-12-24")).toEqual({ kind: "date", value: "2026-12-24" });
    expect(parseBotInput("tomorrow")).toEqual({ kind: "date", value: "tomorrow" });
    expect(parseBotInput("Book")).toEqual({ kind: "book" });
    expect(parseBotInput("talk to a person")).toEqual({ kind: "human" });
    expect(parseBotInput("STOP")).toEqual({ kind: "stop" });
    expect(parseBotInput("what is the weather")).toEqual({ kind: "unknown" });
  });
});

describe("isWithinServiceWindow", () => {
  const now = new Date("2026-12-23T12:00:00.000Z");

  it("is open within 24 hours of the user's message", () => {
    expect(isWithinServiceWindow(new Date("2026-12-22T12:00:01.000Z"), now)).toBe(true);
  });

  it("is closed after 24 hours", () => {
    expect(isWithinServiceWindow(new Date("2026-12-22T11:59:00.000Z"), now)).toBe(false);
  });

  it("treats a future timestamp as just received", () => {
    expect(isWithinServiceWindow(new Date("2026-12-23T12:05:00.000Z"), now)).toBe(true);
  });
});

describe("whatsappPhoneHash", () => {
  it("is a stable 64-hex pseudonym that differs per number", () => {
    const first = whatsappPhoneHash("+919876543210");

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(whatsappPhoneHash("+919876543210")).toBe(first);
    expect(whatsappPhoneHash("+919876543211")).not.toBe(first);
  });
});
