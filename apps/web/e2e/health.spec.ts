import { expect, test } from "@playwright/test";

test("health endpoint returns ok JSON", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.status()).toBe(200);

  const body = (await response.json()) as {
    status: string;
    service: string;
    timestamp: string;
  };

  expect(body.status).toBe("ok");
  expect(body.service).toBe("bladebook-web");
  expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
});
