import { beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  findActiveTemplate: vi.fn(),
  listMessageTemplates: vi.fn(),
  normalizeTemplateLanguage: vi.fn(
    (language?: string) => language?.trim().toLowerCase() || "en",
  ),
}));

vi.mock("@/lib/data/templates", () => data);

import {
  checkTemplateDefinition,
  getActiveTemplate,
  listTemplatesForAdmin,
  renderTemplateMessage,
  templateParameterValues,
  validateTemplatePayload,
} from "./templates";

const TEMPLATE = {
  id: "template-1",
  code: "a12_payment_receipt",
  name: "A12 payment and receipt",
  channel: "whatsapp" as const,
  language: "en",
  body: "Hi {{customer_name}}, you paid {{amount}}.",
  variables: ["customer_name", "amount"],
  providerTemplateName: "a12_payment_receipt",
  isActive: true,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getActiveTemplate", () => {
  it("returns the exact locale", async () => {
    data.findActiveTemplate.mockResolvedValue({ status: "ok", data: TEMPLATE });

    await expect(getActiveTemplate({ code: "a12_payment_receipt", language: "en" })).resolves.toEqual(
      {
        status: "ok",
        data: { template: TEMPLATE, requestedLanguage: "en", usedFallback: false },
      },
    );
  });

  it("reports an English fallback instead of hiding it", async () => {
    data.findActiveTemplate.mockResolvedValue({ status: "ok", data: TEMPLATE });

    const result = await getActiveTemplate({ code: "a12_payment_receipt", language: "ta" });

    expect(result.status === "ok" && result.data).toEqual({
      template: TEMPLATE,
      requestedLanguage: "ta",
      usedFallback: true,
    });
  });

  it("is a 404 when no active template exists", async () => {
    data.findActiveTemplate.mockResolvedValue({ status: "ok", data: null });

    await expect(getActiveTemplate({ code: "missing" })).resolves.toEqual({
      status: "error",
      error: expect.objectContaining({ code: "TEMPLATE_NOT_FOUND", status: 404 }),
    });
  });

  it("is a 503 when the templates cannot be read", async () => {
    data.findActiveTemplate.mockResolvedValue({ status: "error" });

    await expect(getActiveTemplate({ code: "a12_payment_receipt" })).resolves.toEqual({
      status: "error",
      error: expect.objectContaining({ code: "AUTOMATION_UNAVAILABLE", status: 503 }),
    });
  });
});

describe("listTemplatesForAdmin", () => {
  it("returns the rows or a 503", async () => {
    data.listMessageTemplates.mockResolvedValue({ status: "ok", data: [TEMPLATE] });
    await expect(listTemplatesForAdmin()).resolves.toEqual({ status: "ok", data: [TEMPLATE] });

    data.listMessageTemplates.mockResolvedValue({ status: "error" });
    await expect(listTemplatesForAdmin()).resolves.toEqual({
      status: "error",
      error: expect.objectContaining({ code: "AUTOMATION_UNAVAILABLE" }),
    });
  });
});

describe("template rendering and validation", () => {
  it("renders all-or-nothing through the shared renderer", () => {
    expect(
      renderTemplateMessage(TEMPLATE, { customer_name: "Asha", amount: "₹100" }),
    ).toEqual({ status: "ok", text: "Hi Asha, you paid ₹100." });
    expect(renderTemplateMessage(TEMPLATE, { customer_name: "Asha" })).toEqual({
      status: "error",
      missing: ["amount"],
    });
  });

  it("validates that every placeholder has a payload value", () => {
    expect(
      validateTemplatePayload(TEMPLATE, { customer_name: "Asha", amount: "₹100" }),
    ).toEqual({ status: "ok", placeholders: ["customer_name", "amount"] });
    expect(
      validateTemplatePayload(TEMPLATE, { customer_name: "Asha", amount: null }),
    ).toEqual({ status: "error", missing: ["amount"] });
  });

  it("keeps an empty string as a provided value", () => {
    expect(
      validateTemplatePayload(TEMPLATE, { customer_name: "", amount: "₹0" }),
    ).toEqual({ status: "ok", placeholders: ["customer_name", "amount"] });
  });

  it("maps positional parameter values in declared order", () => {
    expect(
      templateParameterValues(TEMPLATE, { amount: "₹100", customer_name: "Asha" }),
    ).toEqual({ status: "ok", values: ["Asha", "₹100"] });
    expect(templateParameterValues(TEMPLATE, { customer_name: "Asha" })).toEqual({
      status: "error",
      missing: ["amount"],
    });
  });

  it("detects a body/parameter order mismatch", () => {
    expect(checkTemplateDefinition(TEMPLATE)).toEqual({ undeclared: [], unused: [] });
    expect(
      checkTemplateDefinition({ ...TEMPLATE, variables: ["customer_name"] }),
    ).toEqual({ undeclared: ["amount"], unused: [] });
  });
});
