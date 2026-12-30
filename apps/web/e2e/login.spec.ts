import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.use({ viewport: { width: 360, height: 800 } });

for (const mode of ["signup", "customer", "owner"] as const) {
  test("shared login routes " + mode + " to the correct page", async ({ page }) => {
    const register = mode === "signup";
    const owner = mode === "owner";
    const id = owner ? "owner@example.test" : "sample_member";
    let submitted = false;
    await page.route("**/api/v1/account", async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: { data: null } });
      const body = request.postDataJSON();
      expect(body.action).toBe(register ? "register" : "login");
      expect(body.username).toBe(id);
      expect(body.role).toBeUndefined();
      submitted = true;
      return route.fulfill({
        json: {
          data: owner
            ? { destination: "/admin" }
            : { username: id, fullName: "Sample member", mobile: "+919876543210" },
        },
      });
    });
    // Isolate the navigation from admin middleware. The route suite covers authorization.
    await page.route(/\/(admin)?$/, (route) =>
      route.request().isNavigationRequest()
        ? route.fulfill({ contentType: "text/html", body: "<main>Destination</main>" })
        : route.continue(),
    );
    await page.goto(register ? "/signup" : "/login");
    const main = page.getByRole("main");
    await expect(
      main.getByRole("link", { name: register ? "Sign in" : "Create account" }),
    ).toHaveAttribute("href", register ? "/login" : "/signup");
    if (register) {
      await main.getByLabel("Full name").fill("Sample member");
      await main.getByLabel("Mobile number (+91)").fill("9876543210");
    }
    await main
      .getByLabel(register ? "User ID" : "User ID or staff email", { exact: true })
      .fill(id);
    await main.getByLabel("Password", { exact: true }).fill(randomUUID());
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await main
      .getByRole("button", { name: register ? "Create my account" : "Sign in", exact: true })
      .click();
    await expect(page).toHaveURL(owner ? "/admin" : "/");
    expect(submitted).toBe(true);
  });
}
