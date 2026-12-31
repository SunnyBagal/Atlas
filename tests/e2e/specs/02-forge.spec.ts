import { expect, test } from "@playwright/test";
import { apiFetch, signInViaUI } from "../support/helpers";

test.describe("FORGE learning vertical slice", () => {
  test("lesson -> failing attempt -> hint -> passing attempt -> persisted evidence after reload", async ({
    page,
  }) => {
    const { csrfToken } = await signInViaUI(page);

    // Navigate to FORGE workspace
    await page.goto("/forge", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /forge|learning/i }).first()).toBeVisible();

    // Discover seeded lessons & exercises via API so test adapts to curriculum IDs
    const lessonsRes = await apiFetch<{
      items?: Array<{ id: string; title: string; exercise_ids: string[] }>;
    }>(page, "GET", "/api/learn/lessons", csrfToken);
    expect(lessonsRes.status, "GET /api/learn/lessons should succeed").toBe(200);
    const lessons = Array.isArray(lessonsRes.data)
      ? lessonsRes.data
      : (lessonsRes.data.items ?? []);
    expect(lessons.length, "At least one seeded FORGE lesson must exist").toBeGreaterThan(0);

    const targetLesson = lessons.find((l) => l.exercise_ids?.length > 0) ?? lessons[0];
    expect(targetLesson.exercise_ids.length, "Target lesson must have an exercise").toBeGreaterThan(0);
    const exerciseId = targetLesson.exercise_ids[0];

    // Open Learn tab and visit the target lesson in UI
    const learnTab = page.getByRole("tab", { name: /learn/i }).or(page.getByRole("link", { name: /learn/i })).first();
    if (await learnTab.isVisible()) {
      await learnTab.click();
    }
    const lessonLink = page.getByText(targetLesson.title, { exact: false }).first();
    if (await lessonLink.isVisible()) {
      await lessonLink.click();
    }

    // Open Code Lab tab
    const labTab = page
      .getByRole("tab", { name: /code lab|practice|lab/i })
      .or(page.getByRole("button", { name: /code lab|open lab|practice/i }))
      .first();
    await expect(labTab, "Code Lab tab/button should be reachable").toBeVisible();
    await labTab.click();

    // 1. Failing attempt
    const editor = page
      .locator('textarea, [role="textbox"][contenteditable="true"], .cm-content')
      .first();
    await expect(editor, "Code Lab editor should be visible").toBeVisible();
    await editor.fill("def solve(*args, **kwargs):\n    raise RuntimeError('deliberate e2e failure')\n");

    const runBtn = page.getByRole("button", { name: /^run$|run tests|submit/i }).first();
    await expect(runBtn).toBeVisible();
    await runBtn.click();

    await expect(
      page.getByText(/failed|error|runtimeerror|unverified/i).first(),
      "Failing attempt output should be visible",
    ).toBeVisible({ timeout: 20_000 });

    // 2. Reveal a graded hint
    const hintBtn = page.getByRole("button", { name: /hint|reveal hint|show hint/i }).first();
    await expect(hintBtn, "Hint control should be visible").toBeVisible();
    await hintBtn.click();

    // Confirm hint recorded via API
    const exRes = await apiFetch<{ hints_revealed: Array<{ level: number; body_md: string }> }>(
      page,
      "GET",
      `/api/learn/exercises/${exerciseId}`,
      csrfToken,
    );
    expect(exRes.status).toBe(200);
    expect(exRes.data.hints_revealed.length, "Revealing hint must persist hints_revealed").toBeGreaterThanOrEqual(1);

    // 3. Reveal reference solution (after failing attempt) and submit passing attempt
    const solRes = await apiFetch<{ code: string }>(
      page,
      "POST",
      `/api/learn/exercises/${exerciseId}/solution`,
      csrfToken,
      { confirm: true },
    );
    expect(solRes.status, "Solution reveal endpoint should succeed with confirm:true").toBe(200);
    expect(solRes.data.code).toBeTruthy();

    await editor.fill(solRes.data.code);
    const submitBtn = page.getByRole("button", { name: /submit/i }).or(runBtn).first();
    await submitBtn.click();

    await expect(
      page.getByText(/passed/i).first(),
      "Passing attempt status should appear after submitting solution",
    ).toBeVisible({ timeout: 25_000 });

    // 4. Verify evidence survives full page reload
    const evidenceTab = page.getByRole("tab", { name: /evidence/i }).or(page.getByRole("link", { name: /evidence/i })).first();
    await expect(evidenceTab, "Evidence tab should be visible").toBeVisible();
    await evidenceTab.click();

    await page.reload({ waitUntil: "domcontentloaded" });
    const evidenceApi = await apiFetch<{
      rows: Array<{ skill_id: string; state: string; assisted_passes: number; independent_passes: number; items: unknown[] }>;
    }>(page, "GET", "/api/learn/evidence", csrfToken);
    expect(evidenceApi.status).toBe(200);
    const hasPassEvidence = evidenceApi.data.rows.some(
      (r) => (r.assisted_passes + r.independent_passes) > 0 && r.items.length > 0,
    );
    expect(hasPassEvidence, "Persisted pass evidence must exist after reload").toBe(true);
  });
});
