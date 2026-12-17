import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => mocks);

import {
  findActiveTemplate,
  listMessageTemplates,
  normalizeTemplateLanguage,
  parseTemplateVariables,
} from "./templates";

type QueryResult = { data: unknown; error: unknown };

/** Chainable PostgREST builder stand-in; see lib/data/outbox.test.ts. */
function thenableQuery(results: QueryResult | QueryResult[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const next = (): QueryResult =>
    queue === null ? (results as QueryResult) : (queue.shift() ?? { data: null, error: null });

  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    in: vi.fn(() => builder),
    order: vi.fn(() => builder),
    then: (onFulfilled: (value: QueryResult) => unknown) =>
      Promise.resolve(next()).then(onFulfilled),
  };

  return builder;
}

function useClient(client: unknown) {
  mocks.getSupabaseAdminClient.mockReturnValue(client);
}

const ROW = {
  id: "template-1",
  code: "a12_payment_receipt",
  name: "A12 payment and receipt",
  channel: "whatsapp",
  language: "en",
  body: "Hi {{customer_name}}",
  variables: ["customer_name"],
  provider_template_name: "a12_payment_receipt",
  is_active: true,
};

beforeEach(() => {
  mocks.getSupabaseAdminClient.mockReset();
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("parseTemplateVariables", () => {
  it("keeps unique non-empty strings in order", () => {
    expect(parseTemplateVariables(["a", 7, "", "a", " b "])).toEqual(["a", "b"]);
    expect(parseTemplateVariables(null)).toEqual([]);
  });
});

describe("normalizeTemplateLanguage", () => {
  it("lower-cases and defaults to English", () => {
    expect(normalizeTemplateLanguage(" TA ")).toBe("ta");
    expect(normalizeTemplateLanguage(undefined)).toBe("en");
  });
});

describe("findActiveTemplate", () => {
  it("returns the exact locale and maps the row", async () => {
    const query = thenableQuery({ data: [ROW], error: null });
    useClient({ from: vi.fn(() => query) });

    await expect(findActiveTemplate({ code: "a12_payment_receipt", language: "en" })).resolves.toEqual(
      {
        status: "ok",
        data: {
          id: "template-1",
          code: "a12_payment_receipt",
          name: "A12 payment and receipt",
          channel: "whatsapp",
          language: "en",
          body: "Hi {{customer_name}}",
          variables: ["customer_name"],
          providerTemplateName: "a12_payment_receipt",
          isActive: true,
        },
      },
    );
    expect(query.eq).toHaveBeenCalledWith("code", "a12_payment_receipt");
    expect(query.eq).toHaveBeenCalledWith("is_active", true);
    expect(query.in).toHaveBeenCalledWith("language", ["en"]);
  });

  it("falls back to English when the requested locale is missing", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: [ROW], error: null })) });

    const result = await findActiveTemplate({ code: "a12_payment_receipt", language: "ta" });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data?.language).toBe("en");
    }
  });

  it("prefers the exact locale even when English comes back first", async () => {
    useClient({
      from: vi.fn(() =>
        thenableQuery({ data: [ROW, { ...ROW, id: "template-ta", language: "ta" }], error: null }),
      ),
    });

    const result = await findActiveTemplate({ code: "a12_payment_receipt", language: "ta" });

    expect(result.status === "ok" && result.data?.id).toBe("template-ta");
  });

  it("returns null when neither locale has an active template", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: [], error: null })) });

    await expect(findActiveTemplate({ code: "missing" })).resolves.toEqual({
      status: "ok",
      data: null,
    });
  });

  it("fails on a query error or without a client", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: { message: "boom" } })) });

    await expect(findActiveTemplate({ code: "a12_payment_receipt" })).resolves.toEqual({
      status: "error",
    });

    useClient(null);

    await expect(findActiveTemplate({ code: "a12_payment_receipt" })).resolves.toEqual({
      status: "error",
    });
  });
});

describe("listMessageTemplates", () => {
  it("lists every template by code and locale", async () => {
    const query = thenableQuery({
      data: [ROW, { ...ROW, id: "template-ta", language: "ta" }],
      error: null,
    });
    useClient({ from: vi.fn(() => query) });

    const result = await listMessageTemplates();

    expect(result.status === "ok" && result.data).toHaveLength(2);
    expect(query.order).toHaveBeenNthCalledWith(1, "code", { ascending: true });
    expect(query.order).toHaveBeenNthCalledWith(2, "language", { ascending: true });
  });

  it("fails on a query error", async () => {
    useClient({ from: vi.fn(() => thenableQuery({ data: null, error: { message: "boom" } })) });

    await expect(listMessageTemplates()).resolves.toEqual({ status: "error" });
  });
});
