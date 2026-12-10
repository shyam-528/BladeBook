import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));

vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));

import { getPublicBarbers, getPublishedServices } from "./catalogue";

type QueryResult = { data: unknown; error: unknown };

/** A chainable PostgREST builder stand-in: every filter returns itself and awaiting it resolves the result. */
function thenableQuery(result: QueryResult) {
  const execute = Promise.resolve(result);
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    then: execute.then.bind(execute),
  };

  return builder;
}

function configureClient(client: unknown) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
  mocks.createClient.mockReturnValue(client);
}

afterEach(() => {
  vi.unstubAllEnvs();
  mocks.createClient.mockReset();
});

describe("public catalogue reads", () => {
  it("returns empty lists without a client when Supabase is not configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

    await expect(getPublishedServices()).resolves.toEqual({ status: "ok", data: [] });
    await expect(getPublicBarbers()).resolves.toEqual({ status: "ok", data: [] });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("reads published services through the anon-key client and maps them", async () => {
    const query = thenableQuery({
      data: [
        {
          id: "d0000000-0000-4000-8000-000000000021",
          slug: "haircut",
          name: "Haircut",
          description: "A classic cut, washed and styled.",
          category: "Hair",
          price_paise: 20000,
          duration_minutes: 30,
        },
      ],
      error: null,
    });
    const from = vi.fn(() => query);
    configureClient({ from });

    const result = await getPublishedServices({ limit: 3 });

    expect(result).toEqual({
      status: "ok",
      data: [
        {
          id: "d0000000-0000-4000-8000-000000000021",
          slug: "haircut",
          name: "Haircut",
          description: "A classic cut, washed and styled.",
          category: "Hair",
          pricePaise: 20000,
          durationMinutes: 30,
        },
      ],
    });
    expect(mocks.createClient).toHaveBeenCalledWith(
      "http://127.0.0.1:54321",
      "test-anon-key",
      expect.any(Object),
    );
    expect(from).toHaveBeenCalledWith("services");
    expect(query.select).toHaveBeenCalledWith(
      "id, slug, name, description, category, price_paise, duration_minutes",
    );
    expect(query.eq).toHaveBeenCalledWith("is_published", true);
    expect(query.eq).toHaveBeenCalledWith("is_active", true);
    expect(query.limit).toHaveBeenCalledWith(3);
  });

  it("reads barbers from the public staff view", async () => {
    const query = thenableQuery({
      data: [
        {
          id: "d0000000-0000-4000-8000-000000000003",
          display_name: "Demo Barber A",
          title: "Barber",
        },
      ],
      error: null,
    });
    const from = vi.fn(() => query);
    configureClient({ from });

    const result = await getPublicBarbers();

    expect(result).toEqual({
      status: "ok",
      data: [
        {
          id: "d0000000-0000-4000-8000-000000000003",
          displayName: "Demo Barber A",
          title: "Barber",
        },
      ],
    });
    expect(from).toHaveBeenCalledWith("staff_public");
    expect(query.order).toHaveBeenCalledWith("sort_order", { ascending: true });
  });

  it("reports a query error instead of returning partial data", async () => {
    configureClient({ from: () => thenableQuery({ data: null, error: { message: "denied" } }) });

    await expect(getPublishedServices()).resolves.toEqual({ status: "error" });
    await expect(getPublicBarbers()).resolves.toEqual({ status: "error" });
  });

  it("reports a thrown request error", async () => {
    configureClient({
      from: () => {
        throw new Error("network down");
      },
    });

    await expect(getPublishedServices()).resolves.toEqual({ status: "error" });
    await expect(getPublicBarbers()).resolves.toEqual({ status: "error" });
  });
});
