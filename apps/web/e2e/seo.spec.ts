import { expect, test } from "@playwright/test";

test("sitemap.xml lists the public routes and nothing private", async ({ request }) => {
  const response = await request.get("/sitemap.xml");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("xml");

  const body = await response.text();

  for (const path of [
    "/services",
    "/contact",
    "/book",
    "/policies/privacy",
    "/policies/cancellation",
    "/policies/refund",
    "/policies/terms",
  ]) {
    expect(body).toContain(path);
  }

  // The gallery has no published photos in this environment, so it is not
  // advertised (docs/UX-JOURNEYS.md §3.4).
  expect(body).not.toContain("/gallery");
  expect(body).not.toContain("/barbers");
  expect(body).not.toContain("/dev");
  expect(body).not.toContain("/api");
});

test("robots.txt allows the storefront and blocks dev and the API", async ({ request }) => {
  const response = await request.get("/robots.txt");

  expect(response.status()).toBe(200);

  const body = await response.text();

  expect(body).toContain("User-Agent: *");
  expect(body).toContain("Allow: /");
  expect(body).toContain("Disallow: /dev/");
  expect(body).toContain("Disallow: /api/");
  expect(body).toMatch(/^Sitemap: https?:\/\/\S+\/sitemap\.xml$/m);
});
