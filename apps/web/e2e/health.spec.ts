import { expect, test } from "@playwright/test";

test("health endpoint returns ok JSON", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.status()).toBe(200);
  const headers = response.headers();
  expect(headers["x-powered-by"]).toBeUndefined();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");

  const body = (await response.json()) as {
    status: string;
    service: string;
    timestamp: string;
  };

  expect(body.status).toBe("ok");
  expect(body.service).toBe("bladebook-web");
  expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
});
