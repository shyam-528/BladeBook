import { expect, test } from "@playwright/test";

test("cancellation policy opens from the contact page and shows the draft and 2-hour rule", async ({
  page,
}) => {
  await page.goto("/contact");

  await page.getByRole("main").getByRole("link", { name: "Cancellation policy" }).click();

  await expect(page).toHaveURL(/\/policies\/cancellation$/);
  await expect(page.getByRole("heading", { level: 1, name: "Cancellation policy" })).toBeVisible();
  await expect(page.getByText("Draft - needs owner/legal review")).toBeVisible();
  await expect(page.getByText(/2 hours before/).first()).toBeVisible();
  await expect(page.getByText(/Last updated: /)).toBeVisible();
});
