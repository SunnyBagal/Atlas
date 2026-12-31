import { expect, test } from "@playwright/test";
import { apiGet, replaceCodeMirror, signInViaUI } from "../support/helpers";

test.describe("FORGE learning vertical slice", () => {
  test("lesson -> failing attempt -> hint -> passing attempt -> persisted evidence after reload", async ({
    page,
  }) => {
    await signInViaUI(page);

    // 1. Navigate to Forge -> Learn via real navigation links
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Forge" }).click();
    await page.getByRole("navigation", { name: "Forge sections" }).getByRole("link", { name: "Learn" }).click();

    await expect(page.locator("article.reader h1")).toBeVisible();
    const openLabLink = page.getByRole("link", { name: "Open in Code Lab" });
    await expect(openLabLink).toBeVisible();
    await openLabLink.click();

    // 2. Code Lab: if a previous run left this exercise in an assisted cycle, start a fresh cycle via UI
    await expect(page.getByRole("heading", { name: /^Code Lab:/, level: 1 })).toBeVisible();
    const editor = page.getByRole("textbox", { name: /^Code for / });
    await expect(editor).toBeVisible();

    const newCycleBtn = page.getByRole("button", { name: "Start a new cycle" });
    if (await newCycleBtn.isVisible()) {
      await newCycleBtn.click();
      await expect(newCycleBtn).toBeHidden();
    }

    // Submit a deliberately failing attempt through the UI
    await replaceCodeMirror(
      page,
      editor,
      "def solve(*args, **kwargs):\n    raise RuntimeError('deliberate e2e failure')\n",
    );
    await page.getByRole("button", { name: "Run" }).click();

    await expect(
      page.getByRole("heading", {
        name: /Some tests did not pass|The code did not finish/,
        level: 2,
      }),
    ).toBeVisible({ timeout: 25_000 });

    // 3. Reveal hint 1 through the UI
    const hintBtn = page.getByRole("button", { name: /^Show hint 1 of \d+$/ });
    await expect(hintBtn).toBeVisible();
    await hintBtn.click();
    await expect(page.locator("details[open] > summary", { hasText: /^Hint 1 of \d+$/ })).toBeVisible();

    // 4. Reveal the solution through the UI confirmation modal, copy its code, and Submit
    await page.getByRole("button", { name: "Reveal the solution" }).click();
    const solDialog = page.getByRole("dialog", { name: "Reveal the solution?" });
    await expect(solDialog).toBeVisible();
    await solDialog.getByRole("button", { name: "Reveal it" }).click();
    await expect(solDialog).toBeHidden();

    const solutionRegion = page.getByRole("region", { name: "Solution" });
    await expect(solutionRegion).toBeVisible();
    const solutionCode = (await solutionRegion.innerText()).trim();
    expect(solutionCode.length).toBeGreaterThan(0);

    await replaceCodeMirror(page, editor, solutionCode);
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByRole("heading", { name: "All tests passed", level: 2 })).toBeVisible({
      timeout: 25_000,
    });

    // 5. Navigate to Evidence via Forge sections, reload, and verify persistence in UI + read-only API
    await page.getByRole("navigation", { name: "Forge sections" }).getByRole("link", { name: "Evidence" }).click();
    await expect(page.getByRole("heading", { name: "Evidence", level: 1 })).toBeVisible();
    const matrixTable = page.locator("table.matrix");
    await expect(matrixTable).toBeVisible();
    const expanders = matrixTable.locator("button.expander");
    await expect(expanders).not.toHaveCount(0);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Evidence", level: 1 })).toBeVisible();
    await expect(page.locator("table.matrix button.expander")).not.toHaveCount(0);

    // Read-only API check when backed by live server
    if (!process.env.ATLAS_FIXTURE_MODE) {
      const evidenceApi = await apiGet<{
        rows: Array<{ assisted_passes: number; independent_passes: number; items: unknown[] }>;
      }>(page, "/api/learn/evidence");
      expect(evidenceApi.status).toBe(200);
      expect(
        evidenceApi.data.rows.some(
          (r) => r.assisted_passes + r.independent_passes > 0 && r.items.length > 0,
        ),
        "Persisted pass evidence must exist in GET /api/learn/evidence after reload",
      ).toBe(true);
    }
  });
});
