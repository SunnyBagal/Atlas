import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { attachErrorCollectors, signInViaUI } from "../support/helpers";

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "laptop-1280", width: 1280, height: 800 },
  { name: "tablet-1024", width: 1024, height: 768 },
  { name: "mobile-390", width: 390, height: 844 },
] as const;

const ROUTES = [
  "/",
  "/forge/roadmap",
  "/forge/lab",
  "/lens/compare",
  "/approvals",
  "/settings",
] as const;

test.describe("Responsive layout & axe accessibility", () => {
  for (const vp of VIEWPORTS) {
    test(`viewport ${vp.width}x${vp.height}: no horizontal overflow, no runtime errors, axe WCAG A/AA`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const { pageErrors } = attachErrorCollectors(page);
      await signInViaUI(page);

      if (vp.width <= 720) {
        await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
      } else {
        await expect(page.getByRole("navigation", { name: "Workspaces" })).toBeVisible();
      }

      for (const route of ROUTES) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await expect(page.locator("#main")).toBeVisible();
        await expect(page.locator("#main .skeleton")).toHaveCount(0, { timeout: 15_000 });

        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(
          overflow.scrollWidth,
          `Route ${route} at ${vp.width}x${vp.height} overflowed horizontally (${overflow.scrollWidth} > ${overflow.clientWidth})`,
        ).toBeLessThanOrEqual(overflow.clientWidth + 2);

        const axeResults = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();

        const serious = axeResults.violations.filter(
          (v) => v.impact === "critical" || v.impact === "serious",
        );
        expect(
          serious,
          `Serious/critical axe violations on ${route} at ${vp.width}x${vp.height}: ${JSON.stringify(
            serious.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length })),
            null,
            2,
          )}`,
        ).toEqual([]);
      }

      // Keyboard navigation check: Tab moves focus off body once Home is rendered
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Next", level: 1 })).toBeVisible();
      await page.keyboard.press("Tab");
      const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? "NONE");
      expect(activeTag, "Tab should focus an interactive element").not.toBe("BODY");

      expect(pageErrors, `Uncaught page errors at ${vp.width}x${vp.height}`).toEqual([]);
    });
  }
});
