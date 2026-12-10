import { describe, expect, it } from "vitest";

import {
  assertSeedAllowed,
  DEFAULT_LOCAL_DATABASE_URL,
  isLocalDatabaseUrl,
  isProductionEnvironment,
  SeedGuardError,
} from "./seed-guard.mjs";

const REMOTE_DATABASE_URL = "postgresql://postgres:secret@db.example.com:5432/postgres";

describe("seed guard", () => {
  it("allows the default local Supabase URL", () => {
    expect(() =>
      assertSeedAllowed({ env: {}, databaseUrl: DEFAULT_LOCAL_DATABASE_URL }),
    ).not.toThrow();
    expect(isLocalDatabaseUrl(DEFAULT_LOCAL_DATABASE_URL)).toBe(true);
  });

  it.each([
    "postgresql://postgres:postgres@localhost:54322/postgres",
    "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    "postgresql://postgres:postgres@[::1]:54322/postgres",
  ])("treats %s as local", (databaseUrl) => {
    expect(isLocalDatabaseUrl(databaseUrl)).toBe(true);
    expect(() => assertSeedAllowed({ env: {}, databaseUrl })).not.toThrow();
  });

  it("refuses to run when NODE_ENV=production, even on a local URL", () => {
    expect(isProductionEnvironment({ NODE_ENV: "production" })).toBe(true);
    expect(() =>
      assertSeedAllowed({
        env: { NODE_ENV: "production" },
        databaseUrl: DEFAULT_LOCAL_DATABASE_URL,
      }),
    ).toThrow(SeedGuardError);
    expect(() =>
      assertSeedAllowed({
        env: { NODE_ENV: "production" },
        databaseUrl: DEFAULT_LOCAL_DATABASE_URL,
      }),
    ).toThrow(/NODE_ENV=production/);
  });

  it("treats NODE_ENV case-insensitively and ignores surrounding spaces", () => {
    expect(isProductionEnvironment({ NODE_ENV: " Production " })).toBe(true);
    expect(isProductionEnvironment({ NODE_ENV: "development" })).toBe(false);
    expect(isProductionEnvironment({})).toBe(false);
  });

  it("refuses a non-local database host", () => {
    expect(isLocalDatabaseUrl(REMOTE_DATABASE_URL)).toBe(false);
    expect(() => assertSeedAllowed({ env: {}, databaseUrl: REMOTE_DATABASE_URL })).toThrow(
      /not local/,
    );
  });

  it("does not accept a host that merely contains a local name", () => {
    expect(isLocalDatabaseUrl("postgresql://postgres@127.0.0.1.evil.example:5432/postgres")).toBe(
      false,
    );
  });

  it("refuses missing, malformed or non-postgres URLs", () => {
    expect(() => assertSeedAllowed({ env: {}, databaseUrl: "" })).toThrow(/no target database URL/);
    expect(() => assertSeedAllowed({ env: {}, databaseUrl: "not a url" })).toThrow(
      /not a valid URL/,
    );
    expect(() =>
      assertSeedAllowed({ env: {}, databaseUrl: "https://127.0.0.1:54322/postgres" }),
    ).toThrow(/expected a postgres URL/);
  });
});
