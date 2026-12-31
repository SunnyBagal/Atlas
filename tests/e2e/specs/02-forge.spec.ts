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

    // 2. Code Lab: ensure we are on a code exercise with an unrevealed solution and hint 1
    // (on a second run in the same DB, exercise 1 is in its 24 h post-solution cooldown,
    // so select the next available code exercise via the real Exercise picker).
    await expect(page.getByRole("heading", { name: /^Code Lab:/, level: 1 })).toBeVisible();
    const exerciseSelect = page.getByLabel("Exercise");
    await expect(exerciseSelect).toBeVisible();
    const revealBtn = page.getByRole("button", { name: "Reveal the solution" });
    const hint1Btn = page.getByRole("button", { name: /^Show hint 1 of \d+$/ });
    const editor = page.getByRole("textbox", { name: /^Code for / });

    if (!(await revealBtn.isVisible()) || !(await hint1Btn.isVisible()) || !(await editor.isVisible())) {
      const currentVal = await exerciseSelect.inputValue();
      const optionValues = await exerciseSelect.locator("option").evaluateAll((opts) =>
        opts.map((o) => (o as HTMLOptionElement).value),
      );
      let foundFresh = false;
      for (const val of optionValues) {
        if (val === currentVal) continue;
        await exerciseSelect.selectOption(val);
        await expect(page.getByRole("heading", { name: /^Code Lab:/, level: 1 })).toBeVisible();
        // Wait for either the code editor or written answer textarea to mount
        await expect(
          editor.or(page.getByRole("textbox", { name: "Your answer" })),
        ).toBeVisible({ timeout: 10_000 });
        if ((await editor.isVisible()) && (await revealBtn.isVisible()) && (await hint1Btn.isVisible())) {
          foundFresh = true;
          break;
        }
      }
      expect(
        foundFresh,
        "Expected at least one code exercise with unrevealed hint 1 and solution",
      ).toBe(true);
    }

    await expect(editor).toBeVisible();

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
    await expect(hint1Btn).toBeVisible();
    await hint1Btn.click();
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
