import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 2 acceptance: the public site works from 360 px to desktop
 * (docs/PHASES.md Phase 2, docs/SPEC.md §12, docs/UX-JOURNEYS.md §7).
 *
 * Every public route is measured at three reference widths for:
 * - reflow without horizontal scrolling,
 * - exactly one visible h1 and a visible main landmark,
 * - the fixed bottom bar being visible/fixed only below the desktop navigation width,
 * - 44 x 44 CSS px touch targets (inline links in prose are exempt).
 */

/** Every public storefront route delivered in Phase 2 and the booking screens. */
const PUBLIC_ROUTES = [
  "/",
  "/services",
  "/gallery",
  "/contact",
  "/book",
  "/my-bookings",
  "/queue",
  "/policies/privacy",
  "/policies/cancellation",
  "/policies/refund",
  "/policies/terms",
] as const;

/**
 * The booking flow replaces the fixed storefront bar with its own sticky step
 * bar (docs/UX-JOURNEYS.md §4, A2).
 */
const BOTTOM_BAR_HIDDEN_ROUTES = new Set<string>(["/book"]);

/** Reference viewports: smallest supported phone, tablet, desktop. */
const VIEWPORTS = [
  { name: "phone 360x800", width: 360, height: 800 },
  { name: "tablet 768x1024", width: 768, height: 1024 },
  { name: "desktop 1280x800", width: 1280, height: 800 },
] as const;

const DESKTOP_NAV_WIDTH = 800;

/**
 * Waits until streamed server sections have resolved and webfonts are ready,
 * so measurements are taken against the final layout.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("load");
  await page
    .waitForFunction(
      () => document.querySelectorAll('[aria-busy="true"]').length === 0,
      undefined,
      {
        timeout: 10_000,
      },
    )
    .catch(() => {
      // A section that never resolves is covered by its own page tests;
      // the layout checks still run against whatever is rendered.
    });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

/** Layout facts read in one round trip per page. */
function readLayout(page: Page) {
  return page.evaluate(() => {
    const isVisible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);

      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      );
    };

    const main = Array.from(document.querySelectorAll("main"));
    const bottomBar = document.querySelector<HTMLElement>('nav[aria-label="Quick actions"]');
    const root = document.documentElement;

    return {
      overflowPx: root.scrollWidth - root.clientWidth,
      visibleH1Count: Array.from(document.querySelectorAll("h1")).filter(isVisible).length,
      mainCount: main.length,
      mainVisible: main.some(isVisible),
      bottomBar: bottomBar
        ? {
            visible: isVisible(bottomBar),
            position: getComputedStyle(bottomBar).position,
            bottom: Math.round(bottomBar.getBoundingClientRect().bottom),
          }
        : null,
    };
  });
}

/**
 * Interactive elements smaller than 44 x 44 CSS px. Elements hidden from
 * view (the skip link at rest) and inline links inside prose are exempt.
 */
function readSmallTargets(page: Page) {
  return page.evaluate(() => {
    const MIN_TARGET = 44;
    // WCAG 2.5.5 inline exception: links inside a block of prose text.
    const PROSE = "p, address, blockquote, figcaption, dd, dt";

    const isVisuallyHidden = (style: CSSStyleDeclaration) =>
      style.clipPath === "inset(50%)" || style.clip === "rect(0px, 0px, 0px, 0px)";

    return Array.from(
      document.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, summary, [role="button"]',
      ),
    ).flatMap((element) => {
      const style = getComputedStyle(element);

      if (style.display === "none" || style.visibility === "hidden") {
        return [];
      }

      if (isVisuallyHidden(style) || element.closest(PROSE)) {
        return [];
      }

      const rect = element.getBoundingClientRect();

      if (rect.width === 0 || rect.height === 0) {
        return [];
      }

      if (rect.width >= MIN_TARGET && rect.height >= MIN_TARGET) {
        return [];
      }

      const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50);

      return [
        `<${element.tagName.toLowerCase()}> "${text}" is ${Math.round(rect.width)}x${Math.round(rect.height)} px`,
      ];
    });
  });
}

test("narrow laptop windows show the full header in both languages", async ({ page }) => {
  await page.setViewportSize({ width: 905, height: 701 });
  await page.goto("/");
  await settle(page);
  const header = page.getByRole("banner");
  const nav = header.locator("nav");
  const book = header.locator('a[href="/book"]');
  const menu = header.locator("button[aria-controls]");
  const bar = page.locator(".shop-quick-actions");

  for (const language of ["en", "ta"]) {
    if (language === "ta") {
      await header.getByRole("button", { name: "தமிழ்" }).click();
      await expect(header.getByRole("button", { name: "English" })).toBeVisible();
      await settle(page);
    }
    for (const width of [905, DESKTOP_NAV_WIDTH, 1023, 1092]) {
      await page.setViewportSize({ width, height: 701 });
      await expect(nav).toBeVisible();
      await expect(nav.locator("li a:visible")).toHaveCount(4);
      await expect(book).toBeInViewport({ ratio: 1 });
      await expect(menu).toBeHidden();
      await expect(bar).toBeHidden();
      expect((await readLayout(page)).overflowPx).toBeLessThanOrEqual(1);
      expect(await readSmallTargets(page)).toEqual([]);
    }
    await page.setViewportSize({ width: DESKTOP_NAV_WIDTH - 1, height: 701 });
    await expect(bar).toBeVisible();
    await expect(book).toBeHidden();
    await expect(nav).toBeHidden();
    await menu.click();
    await expect(nav).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(nav).toBeHidden();
  }
});

for (const viewport of VIEWPORTS) {
  test.describe(`at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("every public route reflows with one h1 and a main landmark", async ({ page }) => {
      for (const route of PUBLIC_ROUTES) {
        await test.step(route, async () => {
          await page.goto(route);
          await settle(page);

          const layout = await readLayout(page);

          expect
            .soft(layout.overflowPx, `${route}: horizontal overflow (scrollWidth - clientWidth)`)
            .toBeLessThanOrEqual(1);
          expect.soft(layout.visibleH1Count, `${route}: visible h1 count`).toBe(1);
          expect.soft(layout.mainCount, `${route}: main landmark count`).toBe(1);
          expect.soft(layout.mainVisible, `${route}: main landmark visible`).toBe(true);

          if (viewport.width < DESKTOP_NAV_WIDTH) {
            if (BOTTOM_BAR_HIDDEN_ROUTES.has(route)) {
              expect
                .soft(layout.bottomBar?.visible, `${route}: no bottom bar during the booking flow`)
                .toBeFalsy();
            } else {
              expect
                .soft(layout.bottomBar?.visible, `${route}: bottom bar visible with mobile menu`)
                .toBe(true);
              expect
                .soft(layout.bottomBar?.position, `${route}: bottom bar is fixed`)
                .toBe("fixed");
              expect
                .soft(
                  Math.abs((layout.bottomBar?.bottom ?? 0) - viewport.height),
                  `${route}: bottom bar sits on the viewport bottom edge`,
                )
                .toBeLessThanOrEqual(1);
            }
          } else {
            expect
              .soft(
                layout.bottomBar?.visible,
                `${route}: bottom bar hidden with desktop navigation`,
              )
              .toBeFalsy();
          }
        });
      }
    });

    test("every interactive element meets the 44 px touch target", async ({ page }) => {
      // One entry per distinct element size, with the routes that show it, so
      // the failure stays readable when the same footer link repeats.
      const routesByTarget = new Map<string, string[]>();

      for (const route of PUBLIC_ROUTES) {
        await test.step(route, async () => {
          await page.goto(route);
          await settle(page);

          for (const target of await readSmallTargets(page)) {
            routesByTarget.set(target, [...(routesByTarget.get(target) ?? []), route]);
          }
        });
      }

      const report = [...routesByTarget].map(
        ([target, routes]) => `${target} (on ${routes.join(", ")})`,
      );

      expect(report, "interactive elements smaller than 44 x 44 CSS px").toEqual([]);
    });
  });
}
