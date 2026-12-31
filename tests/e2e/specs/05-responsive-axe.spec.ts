import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { attachErrorCollectors, signInViaUI } from "../support/helpers";

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "laptop-1280", width: 1280, height: 800 },
  { name: "tablet-1024", width: 1024, height: 768 },
  { name: "mobile-390", width: 390, height: 844 },
] as const;

const ROUTES = ["/", "/forge", "/lens", "/approvals", "/settings"] as const;

test.describe("Responsive layout & axe accessibility", () => {
  for (const vp of VIEWPORTS) {
    test(`viewport ${vp.width}x${vp.height}: no horizontal overflow, no runtime errors, axe WCAG A/AA`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const { pageErrors } = attachErrorCollectors(page);
      await signInViaUI(page);

      for (const route of ROUTES) {
        await page.goto(route, { waitUntil: "networkidle" });

        // Check horizontal overflow (tolerant by 2px for subpixel rounding)
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(
          overflow.scrollWidth,
          `Route ${route} at ${vp.width}x${vp.height} overflowed horizontally (${overflow.scrollWidth} > ${overflow.clientWidth})`,
        ).toBeLessThanOrEqual(overflow.clientWidth + 2);

        // Run axe-core WCAG 2 A/AA check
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

      // Keyboard navigation check on desktop: Tab moves focus off body
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.keyboard.press("Tab");
      const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? "NONE");
      expect(activeTag, "Tab should focus an interactive element").not.toBe("BODY");

      expect(pageErrors, `Uncaught page errors at ${vp.width}x${vp.height}`).toEqual([]);
    });
  }
});
