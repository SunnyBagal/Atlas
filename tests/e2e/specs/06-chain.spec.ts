import { expect, test, type Page } from "@playwright/test";
import { apiGet, BASE_URL, replaceCodeMirror, signInViaUI } from "../support/helpers";

async function csrfPost<T>(page: Page, apiPath: string, body?: unknown): Promise<{ status: number; data: T }> {
  const session = await apiGet<{ csrf_token: string }>(page, "/api/session");
  expect(session.status).toBe(200);
  const resp = await page.request.post(`${BASE_URL}${apiPath}`, {
    headers: {
      "Content-Type": "application/json",
      Origin: new URL(BASE_URL).origin,
      "X-CSRF-Token": session.data.csrf_token,
    },
    data: body ?? {},
  });
  const text = await resp.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // keep raw text
  }
  return { status: resp.status(), data: parsed as T };
}

/**
 * Phase 3 cross-agent chain (API_CONTRACTS.md v2, "Chain that phase 3 must prove"):
 *   FORGE learning artifact
 *   -> share to `vector` (approval)
 *   -> `/career/inbox`
 *   -> evidence, confirmed
 *   -> match shows the requirement as `evidence`
 *   -> application, marked applied by the owner, follow-up date
 *   -> share to `helm` (approval)
 *   -> `/chief/handoffs/{id}/task`
 *   -> plan (propose + accept)
 *   -> complete with evidence.
 *
 * Skipped per T-205 until VECTOR and HELM screens are live; remove `.skip` once unblocked
 * and wire any API-backed VECTOR/HELM steps to their live UI controls.
 */
test.describe.skip("Phase 3 cross-agent chain (FORGE -> VECTOR -> HELM)", () => {
  test("FORGE artifact -> VECTOR approval & inbox -> confirmed evidence -> match -> applied + follow-up -> HELM approval -> task -> plan -> complete with evidence", async ({
    page,
  }) => {
    const suffix = Date.now();
    const workTitle = `Chain PyTorch Evidence ${suffix}`;
    const skillName = `PyTorch Chain Skill ${suffix}`;
    const jobTitle = `ML Systems Engineer ${suffix}`;
    const employer = `ChainLabs ${suffix}`;
    const followUpDate = "2027-01-15";
    const planDate = "2027-01-11"; // Monday

    await signInViaUI(page);

    // -----------------------------------------------------------------------
    // 1. FORGE: ensure a passed attempt exists, save as work, and request share to VECTOR (UI)
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Forge" }).click();
    await page.getByRole("navigation", { name: "Forge sections" }).getByRole("link", { name: "Projects" }).click();
    await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();

    const saveAttemptBtn = page.getByRole("button", { name: "Save as work" }).first();
    if (!(await saveAttemptBtn.isVisible())) {
      await page.getByRole("navigation", { name: "Forge sections" }).getByRole("link", { name: "Code Lab" }).click();
      await expect(page.getByRole("heading", { name: /^Code Lab:/, level: 1 })).toBeVisible();
      const revealBtn = page.getByRole("button", { name: "Reveal the solution" });
      if (await revealBtn.isVisible()) {
        await revealBtn.click();
        const solDlg = page.getByRole("dialog", { name: "Reveal the solution?" });
        await solDlg.getByRole("button", { name: "Reveal it" }).click();
        await expect(solDlg).toBeHidden();
      } else {
        await page.getByRole("button", { name: "Show the solution again" }).click();
      }
      const solCode = (await page.getByRole("region", { name: "Solution" }).innerText()).trim();
      const editor = page.getByRole("textbox", { name: /^Code for / });
      await replaceCodeMirror(page, editor, solCode);
      await page.getByRole("button", { name: "Submit" }).click();
      await expect(page.getByRole("heading", { name: "All tests passed", level: 2 })).toBeVisible({
        timeout: 25_000,
      });
      await page.getByRole("navigation", { name: "Forge sections" }).getByRole("link", { name: "Projects" }).click();
    }

    await expect(saveAttemptBtn).toBeVisible();
    await saveAttemptBtn.click();
    const saveDlg = page.getByRole("dialog", { name: "Save as work" });
    await expect(saveDlg).toBeVisible();
    await saveDlg.getByLabel("Title").fill(workTitle);
    await saveDlg.getByLabel(/^What it shows/).fill("Verified PyTorch implementation for Phase 3 chain");
    await saveDlg.getByRole("button", { name: "Save work" }).click();
    await expect(saveDlg).toBeHidden();

    // Capture the created FORGE artifact ID (read-only) and verify pre-approval boundary (403)
    const forgeArtifacts = await apiGet<{ items: Array<{ id: string; title: string }> }>(
      page,
      "/api/artifacts?agent=forge",
    );
    expect(forgeArtifacts.status).toBe(200);
    const artifact = forgeArtifacts.data.items.find((a) => a.title === workTitle);
    expect(artifact, `Expected FORGE artifact "${workTitle}"`).toBeTruthy();

    // Request share from FORGE to VECTOR through UI
    const workItem = page.locator("li.work", { hasText: workTitle });
    await expect(workItem).toBeVisible();
    await workItem.getByRole("button", { name: "Share" }).click();
    const shareDlg = page.getByRole("dialog", { name: `Share "${workTitle}"` });
    await expect(shareDlg).toBeVisible();
    await shareDlg.getByRole("combobox", { name: /^Agent/ }).selectOption("vector");
    await shareDlg.getByLabel("Note for the agent").fill("Use as confirmed PyTorch skill evidence");
    await shareDlg.getByRole("button", { name: "Request approval" }).click();
    await expect(shareDlg).toBeHidden();

    // Before approval, VECTOR must NOT be allowed to attach FORGE's artifact as evidence (403)
    const skillCreate = await csrfPost<{ id: string; level: string }>(page, "/api/career/skills", {
      name: skillName,
    });
    expect([200, 201]).toContain(skillCreate.status);
    const preApprovalEvidence = await csrfPost(page, "/api/career/evidence", {
      skill_ids: [skillCreate.data.id],
      kind: "artifact",
      title: workTitle,
      artifact_id: artifact!.id,
      note: "Attempt before approval must be forbidden",
    });
    expect(preApprovalEvidence.status).toBe(403);

    // -----------------------------------------------------------------------
    // 2. APPROVALS: approve FORGE -> VECTOR share through real UI
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: /^Approvals/ }).click();
    const vecApprovalPick = page.locator("button.pick", { hasText: workTitle });
    await expect(vecApprovalPick).toBeVisible();
    await vecApprovalPick.click();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(vecApprovalPick).toContainText("Approved");

    // -----------------------------------------------------------------------
    // 3. VECTOR: /career/inbox -> confirmed evidence -> job -> match shows requirement as `evidence`
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Vector" }).click();
    await expect(page.locator("#main")).toBeVisible();

    const inbox = await apiGet<{
      items?: Array<{ handoff_id: string; from: string; artifacts: Array<{ id: string }> }>;
    }>(page, "/api/career/inbox");
    expect(inbox.status).toBe(200);
    const inboxItems = Array.isArray(inbox.data) ? inbox.data : (inbox.data.items ?? []);
    expect(
      inboxItems.some(
        (h: { from: string; artifacts: Array<{ id: string }> }) =>
          h.from === "forge" && h.artifacts.some((a) => a.id === artifact!.id),
      ),
      "Accepted FORGE handoff must appear in GET /api/career/inbox",
    ).toBe(true);

    // Convert inbox artifact into evidence and confirm it (skill level becomes "evidenced")
    const evCreate = await csrfPost<{ id: string; confirmed_at: string | null }>(
      page,
      "/api/career/evidence",
      {
        skill_ids: [skillCreate.data.id],
        kind: "artifact",
        title: workTitle,
        artifact_id: artifact!.id,
        note: "Confirmed from FORGE handoff",
      },
    );
    expect([200, 201]).toContain(evCreate.status);

    const evConfirm = await csrfPost<{ id: string; confirmed_at: string | null }>(
      page,
      `/api/career/evidence/${evCreate.data.id}/confirm`,
    );
    expect(evConfirm.status).toBe(200);
    expect(evConfirm.data.confirmed_at).toBeTruthy();

    // Create job requiring that skill, verify owner availability check, and run deterministic match
    const jobCreate = await csrfPost<{ id: string; requirements: Array<{ id: string; text: string }> }>(
      page,
      "/api/career/jobs",
      {
        title: jobTitle,
        employer,
        location: "Bengaluru",
        work_mode: "remote",
        seniority: "senior",
        source_name: "manual_paste",
        description: `Synthetic chain job requiring ${skillName}`,
        requirements: [
          {
            text: skillName,
            kind: "required",
            skill_id: skillCreate.data.id,
          },
        ],
      },
    );
    expect([200, 201]).toContain(jobCreate.status);

    const jobCheck = await csrfPost<{ availability: string }>(
      page,
      `/api/career/jobs/${jobCreate.data.id}/check`,
      { availability: "open", note: "Checked live in chain test" },
    );
    expect(jobCheck.status).toBe(200);
    expect(jobCheck.data.availability).toBe("open");

    const matchResp = await csrfPost<{
      id: string;
      requirements: Array<{ requirement_id: string; state: string; evidence_ids: string[] }>;
      recommendation: string;
    }>(page, `/api/career/jobs/${jobCreate.data.id}/match`);
    expect([200, 201]).toContain(matchResp.status);
    expect(
      matchResp.data.requirements.some(
        (r) => r.state === "evidence" && r.evidence_ids.includes(evCreate.data.id),
      ),
      "Match must mark the job requirement as state='evidence' backed by confirmed FORGE evidence",
    ).toBe(true);

    // -----------------------------------------------------------------------
    // 4. VECTOR: create application -> owner marks `applied` with follow-up date -> share to HELM
    // -----------------------------------------------------------------------
    const appCreate = await csrfPost<{ id: string; version: number; status: string }>(
      page,
      "/api/career/applications",
      { job_id: jobCreate.data.id },
    );
    expect([200, 201]).toContain(appCreate.status);

    const appEvent = await csrfPost<{ status: string; version: number }>(
      page,
      `/api/career/applications/${appCreate.data.id}/events`,
      { to: "applied", on: "2027-01-08", note: "Owner applied directly on company site" },
    );
    expect(appEvent.status).toBe(200);
    expect(appEvent.data.status).toBe("applied");

    // Set follow-up date on application
    const sessionForPatch = await apiGet<{ csrf_token: string }>(page, "/api/session");
    const appPatchResp = await page.request.patch(
      `${BASE_URL}/api/career/applications/${appCreate.data.id}`,
      {
        headers: {
          "Content-Type": "application/json",
          Origin: new URL(BASE_URL).origin,
          "X-CSRF-Token": sessionForPatch.data.csrf_token,
        },
        data: {
          version: appEvent.data.version,
          follow_up_on: followUpDate,
          notes: "Follow up after 1 week",
        },
      },
    );
    expect(appPatchResp.status()).toBe(200);

    // Share application summary to HELM (must enter needs_approval)
    const shareToHelm = await csrfPost<{ id: string; status: string; approval_id: string | null }>(
      page,
      `/api/career/applications/${appCreate.data.id}/share`,
      { note: `Schedule follow-up for ${employer}` },
    );
    expect([200, 201, 202]).toContain(shareToHelm.status);
    expect(shareToHelm.data.status).toBe("needs_approval");

    // -----------------------------------------------------------------------
    // 5. APPROVALS: approve VECTOR -> HELM share through real UI
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: /^Approvals/ }).click();
    const helmApprovalPick = page.locator("button.pick", { hasText: employer });
    await expect(helmApprovalPick).toBeVisible();
    await helmApprovalPick.click();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(helmApprovalPick).toContainText("Approved");

    // -----------------------------------------------------------------------
    // 6. HELM: /chief/handoffs/{id}/task -> propose & accept plan -> complete with evidence
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Helm" }).click();
    await expect(page.locator("#main")).toBeVisible();

    const taskTitle = `Follow up on ${employer} application`;
    const handoffTask = await csrfPost<{ id: string; status: string; title: string }>(
      page,
      `/api/chief/handoffs/${shareToHelm.data.id}/task`,
      {
        title: taskTitle,
        finish_condition: "Follow-up message sent and response logged",
        due_on: followUpDate,
      },
    );
    expect([200, 201]).toContain(handoffTask.status);

    // Propose and accept plan for planDate
    const planProposed = await csrfPost<{ id: string; status: string; blocks: Array<{ task_id: string | null }> }>(
      page,
      "/api/chief/plans/propose",
      { date: planDate, minutes: 240 },
    );
    expect([200, 201]).toContain(planProposed.status);
    expect(planProposed.data.status).toBe("proposed");

    const planAccepted = await csrfPost<{ id: string; status: string }>(
      page,
      `/api/chief/plans/${planProposed.data.id}/accept`,
    );
    expect(planAccepted.status).toBe(200);
    expect(planAccepted.data.status).toBe("accepted");

    // Complete task with explicit evidence and verify persistence after reload
    const taskCompleted = await csrfPost<{
      id: string;
      status: string;
      completion_evidence: string | null;
    }>(page, `/api/chief/tasks/${handoffTask.data.id}/complete`, {
      evidence: "Sent follow-up email and logged reply in VECTOR",
      minutes: 20,
    });
    expect(taskCompleted.status).toBe(200);
    expect(taskCompleted.data.status).toBe("done");
    expect(taskCompleted.data.completion_evidence).toContain("Sent follow-up email");

    // Reload HELM and confirm completed task persists in GET /api/chief/tasks/{id}
    await page.reload({ waitUntil: "domcontentloaded" });
    const persistedTask = await apiGet<{ status: string; completion_evidence: string | null }>(
      page,
      `/api/chief/tasks/${handoffTask.data.id}`,
    );
    expect(persistedTask.status).toBe(200);
    expect(persistedTask.data.status).toBe("done");
    expect(persistedTask.data.completion_evidence).toContain("Sent follow-up email");
  });
});
