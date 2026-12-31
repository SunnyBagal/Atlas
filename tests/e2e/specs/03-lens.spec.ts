import { expect, test } from "@playwright/test";
import {
  apiFetch,
  GOLDEN_EXPECTED,
  GOLDEN_PAIRED_JSONL,
  signInViaUI,
} from "../support/helpers";

test.describe("LENS evaluation vertical slice", () => {
  test("import golden fixture -> lock contract -> run -> verify golden counts -> filter regressions -> report", async ({
    page,
  }) => {
    const { csrfToken } = await signInViaUI(page);
    await page.goto("/lens", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /lens|eval|compare/i }).first()).toBeVisible();

    // 1. Validate & reject bad row (no partial import), then import golden 5-row paired fixture
    const invalidCheck = await apiFetch<{ valid: boolean; errors: unknown[] }>(
      page,
      "POST",
      "/api/eval/datasets/validate",
      csrfToken,
      {
        format: "jsonl",
        content: '{"id":"bad","expected":true,"a":1,"b":1}\n',
      },
    );
    expect(invalidCheck.status).toBe(200);
    expect(invalidCheck.data.valid).toBe(false);
    expect(invalidCheck.data.errors.length).toBeGreaterThan(0);

    const dsName = `e2e-golden-${Date.now()}`;
    const dsCreate = await apiFetch<{
      id: string;
      versions: Array<{ id: string; row_count: number }>;
    }>(page, "POST", "/api/eval/datasets", csrfToken, {
      name: dsName,
      origin: "synthetic",
      format: "jsonl",
      content: GOLDEN_PAIRED_JSONL,
      notes: "Synthetic golden 5-row paired fixture imported by Playwright E2E",
    });
    expect([200, 201]).toContain(dsCreate.status);
    const datasetVersionId = dsCreate.data.versions[0].id;
    expect(dsCreate.data.versions[0].row_count).toBe(5);

    // Confirm dataset appears in Datasets tab UI
    const datasetsTab = page.getByRole("tab", { name: /datasets/i }).first();
    await expect(datasetsTab).toBeVisible();
    await datasetsTab.click();
    await expect(page.getByText(dsName)).toBeVisible();

    // 2. Create and LOCK contract (max_regressions=0, critical c1 => must block)
    const contractName = `e2e-contract-${Date.now()}`;
    const contractCreate = await apiFetch<{ id: string; status: string; version: number }>(
      page,
      "POST",
      "/api/eval/contracts",
      csrfToken,
      {
        name: contractName,
        decision: "Verify golden paired fixture blocks on critical regression c1",
        target_users: "Sunny",
        task_boundary: "Synthetic paired binary scoring",
        unit_of_analysis: "case",
        primary_metric: "pass_rate",
        slices: [],
        unacceptable_failures: ["critical regression"],
        max_regressions: 0,
        critical_case_ids: ["c1"],
        min_matched: 4,
        acceptable_drop_pp: 0,
        budget: { max_calls: 10, max_cost_usd: 0 },
        decision_rule: "Block on critical regression or regressed > 0",
      },
    );
    expect([200, 201]).toContain(contractCreate.status);
    expect(contractCreate.data.status).toBe("draft");

    const lockRes = await apiFetch<{ id: string; status: string }>(
      page,
      "POST",
      `/api/eval/contracts/${contractCreate.data.id}/lock`,
      csrfToken,
    );
    expect(lockRes.status).toBe(200);
    expect(lockRes.data.status).toBe("locked");

    // 3. Run replay evaluation against locked contract + golden dataset
    const runCreate = await apiFetch<{ id: string; comparison_id: string | null; status: string }>(
      page,
      "POST",
      "/api/eval/runs",
      csrfToken,
      {
        contract_id: contractCreate.data.id,
        dataset_version_id: datasetVersionId,
        a: { label: "baseline-a", config: { prompt: "v1" } },
        b: { label: "candidate-b", config: { prompt: "v2" } },
        kind: "replay",
      },
    );
    expect(runCreate.status).toBe(202);

    // Poll until comparison is ready
    let comparisonId: string | null = runCreate.data.comparison_id;
    await expect(async () => {
      const st = await apiFetch<{ status: string; comparison_id: string | null }>(
        page,
        "GET",
        `/api/eval/runs/${runCreate.data.id}`,
        csrfToken,
      );
      expect(st.status).toBe(200);
      expect(st.data.status).toBe("succeeded");
      comparisonId = st.data.comparison_id;
      expect(comparisonId).toBeTruthy();
    }).toPass({ timeout: 20_000 });

    // Verify exact golden counts via API
    const cmpRes = await apiFetch<{
      eligible: number;
      matched: number;
      matched_delta_pp: number | null;
      counts: Record<string, number>;
      variants: { a: { passes: number }; b: { passes: number } };
      gate: { decision: string; reasons: string[] };
    }>(page, "GET", `/api/eval/comparisons/${comparisonId}`, csrfToken);
    expect(cmpRes.status).toBe(200);
    expect(cmpRes.data.eligible).toBe(GOLDEN_EXPECTED.eligible);
    expect(cmpRes.data.variants.a.passes).toBe(GOLDEN_EXPECTED.passes_a);
    expect(cmpRes.data.variants.b.passes).toBe(GOLDEN_EXPECTED.passes_b);
    expect(cmpRes.data.matched).toBe(GOLDEN_EXPECTED.matched);
    expect(cmpRes.data.matched_delta_pp).toBe(GOLDEN_EXPECTED.matched_delta_pp);
    expect(cmpRes.data.counts).toEqual(GOLDEN_EXPECTED.counts);
    expect(cmpRes.data.gate.decision).toBe("block");

    // 4. Open Compare tab in UI, verify counts & filter regressions to c1
    const compareTab = page.getByRole("tab", { name: /compare/i }).first();
    await compareTab.click();
    await expect(page.getByText(/block/i).first()).toBeVisible();

    const regressedFilter = page
      .getByRole("button", { name: /regressed/i })
      .or(page.getByText(/regressed/i))
      .first();
    await expect(regressedFilter).toBeVisible();
    await regressedFilter.click();
    await expect(page.getByText("c1", { exact: true }).first()).toBeVisible();

    // 5. Generate report artifact & verify it persists
    const reportRes = await apiFetch<{ id: string; kind: string }>(
      page,
      "POST",
      `/api/eval/comparisons/${comparisonId}/report`,
      csrfToken,
      { format: "markdown" },
    );
    expect([200, 201]).toContain(reportRes.status);
    expect(reportRes.data.id).toBeTruthy();

    const reportsTab = page.getByRole("tab", { name: /reports/i }).first();
    if (await reportsTab.isVisible()) {
      await reportsTab.click();
    }
    const artGet = await apiFetch<{ id: string }>(
      page,
      "GET",
      `/api/artifacts/${reportRes.data.id}`,
      csrfToken,
    );
    expect(artGet.status).toBe(200);
  });
});
