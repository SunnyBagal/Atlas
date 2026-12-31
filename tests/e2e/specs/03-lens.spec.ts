import { expect, test } from "@playwright/test";
import {
  apiGet,
  GOLDEN_EXPECTED,
  GOLDEN_PAIRED_JSONL,
  signInViaUI,
} from "../support/helpers";

test.describe("LENS evaluation vertical slice", () => {
  test("import golden fixture -> lock contract -> run -> verify golden counts -> filter regressions (c1 only) -> report", async ({
    page,
  }) => {
    const suffix = Date.now();
    const dsName = `e2e-golden-${suffix}`;
    const contractName = `e2e-contract-${suffix}`;
    const labelA = `baseline-a-${suffix}`;
    const labelB = `candidate-b-${suffix}`;

    await signInViaUI(page);

    // 1. Navigate to Lens -> Datasets and import the 5-row golden fixture via UI
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Lens" }).click();
    await page.getByRole("navigation", { name: "Lens sections" }).getByRole("link", { name: "Datasets" }).click();

    await page.getByRole("button", { name: "Import" }).click();
    const importDialog = page.getByRole("dialog", { name: "Import a dataset" });
    await expect(importDialog).toBeVisible();

    // First check invalid row rejection through the UI (no partial import)
    await importDialog.getByLabel("Name").fill(dsName);
    await importDialog.getByLabel(/^Rows/).fill('{"id":"bad","expected":true,"a":1,"b":1}\n');
    await importDialog.getByRole("button", { name: "Check rows" }).click();
    await expect(importDialog.getByRole("alert")).toContainText("Nothing has been imported");
    await expect(importDialog.getByRole("button", { name: "Import" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    // Replace with the golden 5-row fixture, validate, and import
    await importDialog.getByLabel(/^Rows/).fill(GOLDEN_PAIRED_JSONL);
    await importDialog.getByRole("button", { name: "Check rows" }).click();
    await expect(importDialog.getByRole("status")).toContainText("5 rows valid");
    await importDialog.getByRole("button", { name: "Import 5 cases" }).click();
    await expect(importDialog).toBeHidden();
    await expect(page.getByRole("heading", { name: dsName, level: 1 })).toBeVisible();

    // 2. Create and LOCK an evaluation contract through the UI
    await page.getByRole("navigation", { name: "Lens sections" }).getByRole("link", { name: "Contracts" }).click();
    await page.getByRole("button", { name: "New" }).click();
    await expect(page.getByRole("heading", { name: "New contract", level: 1 })).toBeVisible();

    await page.getByLabel("Name").fill(contractName);
    await page.getByLabel(/^What are you deciding\?/).fill("Verify golden fixture blocks on critical c1 regression");
    await page.getByLabel(/^Lost cases allowed/).fill("0");
    await page.getByLabel(/^Matched cases needed/).fill("4");
    await page.getByLabel(/^Accepted drop, points/).fill("0");
    await page.getByLabel(/^Critical case IDs/).fill("c1");
    await page.getByLabel("The rule in words").fill("Block on critical regression c1 or regressed > 0");
    await page.getByRole("button", { name: "Save draft" }).click();

    await expect(page.getByRole("heading", { name: contractName, level: 1 })).toBeVisible();
    const lockBtn = page.getByRole("button", { name: "Lock", exact: true });
    await expect(lockBtn).not.toHaveAttribute("aria-disabled", "true");
    await lockBtn.click();

    const lockDialog = page.getByRole("dialog", { name: "Lock this contract?" });
    await expect(lockDialog).toBeVisible();
    await lockDialog.getByRole("button", { name: "Lock", exact: true }).click();
    await expect(lockDialog).toBeHidden();

    // 3. Start replay run through the UI
    const runWithItBtn = page.getByRole("button", { name: "Run with it" });
    await expect(runWithItBtn).toBeVisible();
    await runWithItBtn.click();

    await expect(page.getByRole("heading", { name: "Score saved outputs", level: 1 })).toBeVisible();
    await page.getByLabel("Dataset").selectOption({ label: `${dsName}, version 1` });
    await page.getByRole("group", { name: "A, the baseline" }).getByLabel("Name").fill(labelA);
    await page.getByRole("group", { name: "B, the candidate" }).getByLabel("Name").fill(labelB);

    // Capture any pre-existing top run link so we never open an older completed comparison
    const newestRunRow = page.locator("section.runs-list li.run-row").first();
    const prevTopLink = newestRunRow.getByRole("link", { name: "Open comparison" });
    const prevTopHref = (await prevTopLink.isVisible())
      ? await prevTopLink.getAttribute("href")
      : null;

    await page.getByRole("button", { name: "Start run" }).click();

    // Wait for the newly created run to finish and expose its own comparison link
    const openComparisonLink = newestRunRow.getByRole("link", { name: "Open comparison" });
    await expect(openComparisonLink).toBeVisible({ timeout: 25_000 });
    if (prevTopHref) {
      await expect(openComparisonLink).not.toHaveAttribute("href", prevTopHref, {
        timeout: 25_000,
      });
    }
    await openComparisonLink.click();

    // 4. Verify exact golden counts, Blocked gate, and strict regression filtering (c1 shown, c2-c5 hidden)
    await expect(
      page.getByRole("heading", { name: `Compare ${labelA} and ${labelB}`, level: 1 }),
    ).toBeVisible();

    const strip = page.getByRole("group", {
      name: "Paired results. Choose a group to filter the cases.",
    });
    await expect(strip).toContainText("2 of 5 passed");
    await expect(strip).toContainText("3 of 5 passed");

    const regressedBtn = strip.getByRole("button", { name: "1 Regressed", exact: true });
    await expect(regressedBtn).toBeVisible();
    await expect(strip.getByRole("button", { name: "1 Improved", exact: true })).toBeVisible();
    await expect(strip.getByRole("button", { name: "1 Both passed", exact: true })).toBeVisible();
    await expect(strip.getByRole("button", { name: "1 Both failed", exact: true })).toBeVisible();
    await expect(strip.getByRole("button", { name: "1 Unmatched", exact: true })).toBeVisible();

    await expect(page.getByRole("region", { name: "Primary metric" })).toContainText(
      "0.0 pp paired difference on 4 matched cases",
    );
    await expect(page.locator("section.gate-box")).toContainText("Blocked");

    // Click Regressed filter and verify ONLY c1 is shown (c2, c3, c4, c5 must NOT be present)
    await regressedBtn.click();
    await expect(regressedBtn).toHaveAttribute("aria-pressed", "true");

    const casesSection = page.getByRole("region", { name: "Cases" });
    await expect(casesSection.getByRole("button", { name: "c1", exact: true })).toBeVisible();
    await expect(casesSection.getByRole("button", { name: "c2", exact: true })).toHaveCount(0);
    await expect(casesSection.getByRole("button", { name: "c3", exact: true })).toHaveCount(0);
    await expect(casesSection.getByRole("button", { name: "c4", exact: true })).toHaveCount(0);
    await expect(casesSection.getByRole("button", { name: "c5", exact: true })).toHaveCount(0);

    // Reset filter and confirm all 5 cases return
    await casesSection.getByRole("button", { name: "Show all cases" }).click();
    for (const cid of ["c1", "c2", "c3", "c4", "c5"]) {
      await expect(casesSection.getByRole("button", { name: cid, exact: true })).toBeVisible();
    }

    // Read-only API check of persisted comparison counts when backed by live server
    const comparisonId = new URL(page.url()).pathname.split("/").pop();
    expect(comparisonId).toBeTruthy();
    if (!process.env.ATLAS_FIXTURE_MODE) {
      const cmpApi = await apiGet<{
        eligible: number;
        matched: number;
        matched_delta_pp: number | null;
        counts: Record<string, number>;
        variants: { a: { passes: number }; b: { passes: number } };
        gate: { decision: string };
      }>(page, `/api/eval/comparisons/${comparisonId}`);
      expect(cmpApi.status).toBe(200);
      expect(cmpApi.data.eligible).toBe(GOLDEN_EXPECTED.eligible);
      expect(cmpApi.data.variants.a.passes).toBe(GOLDEN_EXPECTED.passes_a);
      expect(cmpApi.data.variants.b.passes).toBe(GOLDEN_EXPECTED.passes_b);
      expect(cmpApi.data.matched).toBe(GOLDEN_EXPECTED.matched);
      expect(cmpApi.data.matched_delta_pp).toBe(GOLDEN_EXPECTED.matched_delta_pp);
      expect(cmpApi.data.counts).toEqual(GOLDEN_EXPECTED.counts);
      expect(cmpApi.data.gate.decision).toBe("block");
    }

    // 5. Generate report through the UI and verify it persists after reload
    await page.getByRole("navigation", { name: "Lens sections" }).getByRole("link", { name: "Reports" }).click();
    await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();

    const compSelect = page.getByLabel("Comparison");
    const matchingOpt = await compSelect
      .locator("option", { hasText: `${labelA} and ${labelB}` })
      .getAttribute("value");
    expect(matchingOpt, `Comparison select should include ${labelA} and ${labelB}`).toBeTruthy();
    await compSelect.selectOption(matchingOpt!);
    await page.getByLabel("Format").selectOption("markdown");
    await page.getByRole("button", { name: "Write report" }).click();

    const artifactDialog = page.getByRole("dialog");
    await expect(artifactDialog).toBeVisible();
    await expect(artifactDialog).toContainText("SHA-256");
    const reportTitle = (await artifactDialog.locator("h2").innerText()).trim();
    await artifactDialog.getByRole("button", { name: "Close" }).click();
    await expect(artifactDialog).toBeHidden();

    // Verify report artifact appears in the Reports table; on live DB also verify reload persistence
    await expect(page.getByRole("button", { name: reportTitle, exact: true })).toBeVisible();
    if (!process.env.ATLAS_FIXTURE_MODE) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
      await expect(page.getByRole("button", { name: reportTitle, exact: true })).toBeVisible();
    }
  });
});
