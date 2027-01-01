import { expect, test, type Page } from "@playwright/test";
import { apiGet, BASE_URL, replaceCodeMirror, signInViaUI } from "../support/helpers";

async function csrfRequest<T>(
  page: Page,
  method: "POST" | "DELETE",
  apiPath: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const session = await apiGet<{ csrf_token: string }>(page, "/api/session");
  expect(session.status).toBe(200);
  const headers = {
    "Content-Type": "application/json",
    Origin: new URL(BASE_URL).origin,
    "X-CSRF-Token": session.data.csrf_token,
  };
  const resp =
    method === "POST"
      ? await page.request.post(`${BASE_URL}${apiPath}`, { headers, data: body ?? {} })
      : await page.request.delete(`${BASE_URL}${apiPath}`, { headers });
  const text = await resp.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // keep raw text
  }
  return { status: resp.status(), data: parsed as T };
}

function addDaysLocal(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Phase 3 cross-agent chain (API_CONTRACTS.md v2, "Chain that phase 3 must prove"):
 *   FORGE learning artifact
 *   -> share to `vector` (assert VECTOR cannot read artifact before approval -> 403)
 *   -> approval in UI
 *   -> VECTOR inbox -> confirm as evidence
 *   -> add job, record availability check, run match -> match shows `Evidence`
 *   -> save to pipeline -> drag to Applied -> "Record that you applied" dialog
 *   -> set follow-up date -> share to `helm`
 *   -> (assert HELM cannot read summary artifact before approval -> 403 & handoff->task -> 409)
 *   -> approval in UI
 *   -> HELM handoffs -> Make a task -> plan -> accept -> complete with evidence -> reload persists.
 */
test.describe("Phase 3 cross-agent chain (FORGE -> VECTOR -> HELM)", () => {
  test("FORGE artifact -> VECTOR approval & inbox -> confirmed evidence -> match -> Record that you applied + follow-up -> HELM approval -> task -> plan -> complete with evidence", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const suffix = Date.now();
    const workTitle = `Chain PyTorch Evidence ${suffix}`;
    const skillName = `PyTorch Chain Skill ${suffix}`;
    const jobTitle = `ML Systems Engineer ${suffix}`;
    const employer = `ChainLabs ${suffix}`;
    const taskTitle = `Follow up on ${employer} application`;
    const evidenceText = `Sent follow-up email and logged reply for ${employer}`;
    const tomorrow = addDaysLocal(1);

    await signInViaUI(page);

    // -----------------------------------------------------------------------
    // 1. FORGE: ensure a passed attempt exists, save as work, share to VECTOR (UI)
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Forge" }).click();
    await page.getByRole("navigation", { name: "Forge sections" }).getByRole("link", { name: "Projects" }).click();
    await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();

    // Wait for Projects content to settle (either passed attempts or empty message)
    await expect(
      page
        .getByRole("button", { name: "Save as work" })
        .first()
        .or(page.getByText(/Submit an exercise in/i)),
    ).toBeVisible();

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
      await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    }

    await expect(saveAttemptBtn).toBeVisible();
    await saveAttemptBtn.click();
    const saveDlg = page.getByRole("dialog", { name: "Save as work" });
    await expect(saveDlg).toBeVisible();
    await saveDlg.getByLabel("Title").fill(workTitle);
    await saveDlg.getByLabel(/^What it shows/).fill("Verified PyTorch implementation for Phase 3 chain");
    await saveDlg.getByRole("button", { name: "Save work" }).click();
    await expect(saveDlg).toBeHidden();

    // Capture FORGE artifact ID (read-only) for the pre-approval 403 boundary assertion
    const forgeArtifacts = await apiGet<{ items: Array<{ id: string; title: string }> }>(
      page,
      "/api/artifacts?agent=forge",
    );
    expect(forgeArtifacts.status).toBe(200);
    const forgeArtifact = forgeArtifacts.data.items.find((a) => a.title === workTitle);
    expect(forgeArtifact, `Expected FORGE artifact "${workTitle}"`).toBeTruthy();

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

    // -----------------------------------------------------------------------
    // 2. PRE-APPROVAL BOUNDARY #1: VECTOR cannot read FORGE's artifact before approval
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Vector" }).click();
    await page.getByRole("navigation", { name: "Vector sections" }).getByRole("link", { name: "Profile" }).click();
    await expect(page.getByRole("heading", { name: "Profile", level: 1 })).toBeVisible();

    // Add our unique skill through the real Profile UI
    await page.getByRole("textbox", { name: "New skill" }).fill(skillName);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.locator(".vc-skills").getByText(skillName)).toBeVisible();

    // Inbox UI and API must NOT show the unapproved FORGE artifact
    await expect(page.locator("#main")).not.toContainText(workTitle);
    const preInbox = await apiGet<{
      items?: Array<{ handoff_id: string; artifacts: Array<{ id: string }> }>;
    }>(page, "/api/career/inbox");
    expect(preInbox.status).toBe(200);
    const preInboxItems = preInbox.data.items ?? [];
    expect(
      preInboxItems.some((h) => h.artifacts.some((a) => a.id === forgeArtifact!.id)),
      "Unapproved FORGE artifact must not appear in GET /api/career/inbox",
    ).toBe(false);

    // Direct VECTOR read of FORGE's artifact via POST /api/career/evidence must return 403
    const skillsList = await apiGet<{ items: Array<{ id: string; name: string }> }>(
      page,
      "/api/career/skills",
    );
    expect(skillsList.status).toBe(200);
    const skill = skillsList.data.items.find((s) => s.name === skillName);
    expect(skill, `Expected skill "${skillName}"`).toBeTruthy();

    const preVecRead = await csrfRequest(page, "POST", "/api/career/evidence", {
      skill_ids: [skill!.id],
      kind: "artifact",
      title: workTitle,
      artifact_id: forgeArtifact!.id,
      note: "Pre-approval read must be denied",
    });
    expect(preVecRead.status).toBe(403);

    // -----------------------------------------------------------------------
    // 3. APPROVALS UI: approve FORGE -> VECTOR share
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: /^Approvals/ }).click();
    const vecApprovalPick = page.locator("button.pick", { hasText: workTitle });
    await expect(vecApprovalPick).toBeVisible();
    await vecApprovalPick.click();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(vecApprovalPick).toContainText("Approved");

    // -----------------------------------------------------------------------
    // 4. VECTOR UI: inbox -> confirm evidence -> add job -> check open -> match shows Evidence
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Vector" }).click();
    await page.getByRole("navigation", { name: "Vector sections" }).getByRole("link", { name: "Profile" }).click();
    await expect(page.getByRole("heading", { name: "Profile", level: 1 })).toBeVisible();

    const inboxRegion = page.getByRole("region", { name: "Shared with you" });
    await expect(inboxRegion).toContainText(workTitle);
    const inboxItem = inboxRegion.locator("li", { hasText: workTitle });
    await inboxItem.getByRole("combobox", { name: `Skill that ${workTitle} shows` }).selectOption({ label: skillName });
    await inboxItem.getByRole("button", { name: "Confirm as evidence" }).click();
    await expect(inboxItem).toBeHidden();
    await expect(page.locator(".vc-skills").locator("li", { hasText: skillName })).toContainText(
      "Evidence confirmed",
    );

    // Opportunities: add job via UI listing paste, link requirement to skillName, save
    await page.getByRole("navigation", { name: "Vector sections" }).getByRole("link", { name: "Opportunities" }).click();
    await expect(page.getByRole("heading", { name: "Opportunities", level: 1 })).toBeVisible();
    await page.getByRole("button", { name: /^Add( jobs)?$/ }).first().click();

    const addDlg = page.getByRole("dialog", { name: "Add jobs" });
    await expect(addDlg).toBeVisible();
    await addDlg.getByLabel("Listing text").fill(
      [
        `Title: ${jobTitle}`,
        `Employer: ${employer}`,
        "Location: Bengaluru",
        "Work mode: Remote",
        "Seniority: Senior",
        "Requirements:",
        `- ${skillName}`,
      ].join("\n"),
    );
    await addDlg.getByRole("button", { name: "Read it" }).click();

    const reqSkillSelect = addDlg.getByRole("combobox", { name: "Requirement 1: your skill" });
    await expect(reqSkillSelect).toBeVisible();
    await reqSkillSelect.selectOption({ label: skillName });
    await addDlg.getByRole("button", { name: "Save 1 job" }).click();
    await expect(addDlg).toBeHidden();

    // Job detail view: record availability check ("It is open") and run match
    await expect(page.getByRole("heading", { name: jobTitle, level: 2 })).toBeVisible();
    await page.getByRole("button", { name: "Record a check" }).click();
    const checkDlg = page.getByRole("dialog", { name: "Is this job still open?" });
    await expect(checkDlg).toBeVisible();
    await checkDlg.getByRole("radio", { name: "It is open" }).check();
    await checkDlg.getByRole("button", { name: "Record check" }).click();
    await expect(checkDlg).toBeHidden();
    await expect(page.getByText(/Open when you checked/)).toBeVisible();

    await page.getByRole("button", { name: /^(Check|Update) the match$/ }).click();
    const reqRow = page.locator("table.vc-req tbody tr", { hasText: skillName });
    await expect(reqRow).toBeVisible();
    await expect(reqRow).toContainText("Evidence");

    // Save to pipeline -> opens ApplicationSheet on /vector/pipeline/:id
    await page.getByRole("button", { name: "Save to pipeline" }).click();
    const appSheet = page.getByRole("dialog", { name: `${jobTitle}, ${employer}` });
    await expect(appSheet).toBeVisible();

    // -----------------------------------------------------------------------
    // 5. VECTOR PIPELINE UI: drag card to Applied -> "Record that you applied" -> follow-up -> Share with Helm
    // -----------------------------------------------------------------------
    await appSheet.getByRole("button", { name: "Close" }).click();
    await expect(appSheet).toBeHidden();

    await expect(page.getByRole("heading", { name: "Pipeline", level: 1 })).toBeVisible();
    const boardBtn = page.getByRole("button", { name: "Board", exact: true });
    if ((await boardBtn.getAttribute("aria-pressed")) !== "true") {
      await boardBtn.click();
    }

    const card = page.locator("button.vc-card", { hasText: jobTitle });
    const appliedCol = page.getByRole("region", { name: /^Applied,/ });
    await expect(card).toBeVisible();
    await card.dragTo(appliedCol);

    const appliedDlg = page.getByRole("dialog", { name: "Record that you applied" });
    await expect(appliedDlg).toBeVisible();
    await appliedDlg.getByLabel("Note").fill("Owner applied directly on company site");
    await appliedDlg.getByRole("button", { name: "I applied" }).click();
    await expect(appliedDlg).toBeHidden();

    const appliedCard = appliedCol.locator("button.vc-card", { hasText: jobTitle });
    await expect(appliedCard).toBeVisible();
    await appliedCard.click();

    await expect(appSheet).toBeVisible();
    await appSheet.getByLabel("Follow up on").fill(tomorrow);
    await appSheet.getByLabel("Private notes").fill("Follow up after reviewing application");
    await appSheet.getByRole("button", { name: "Save", exact: true }).click();
    await expect(appSheet.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

    await appSheet.getByLabel("What should Helm do?").fill(`Schedule follow-up for ${employer}`);
    await appSheet.getByRole("button", { name: "Ask to share" }).click();
    await expect(appSheet.getByText("Waiting for your approval.")).toBeVisible();

    // -----------------------------------------------------------------------
    // 6. PRE-APPROVAL BOUNDARY #2: HELM cannot read VECTOR's summary artifact before approval
    // -----------------------------------------------------------------------
    const handoffsResp = await apiGet<{
      items: Array<{
        id: string;
        from: string;
        to: string;
        status: string;
        note: string;
        artifact_ids: string[];
      }>;
    }>(page, "/api/handoffs");
    expect(handoffsResp.status).toBe(200);
    const pendingHelmHandoff = handoffsResp.data.items.find(
      (h) => h.from === "vector" && h.to === "helm" && h.status === "needs_approval" && h.note.includes(employer),
    );
    expect(pendingHelmHandoff, `Expected pending VECTOR->HELM handoff for ${employer}`).toBeTruthy();
    expect(pendingHelmHandoff!.artifact_ids.length).toBeGreaterThan(0);
    const vectorSummaryArtifactId = pendingHelmHandoff!.artifact_ids[0]!;

    // HELM cannot turn an unapproved handoff into a task (409)
    const preHandoffTask = await csrfRequest(
      page,
      "POST",
      `/api/chief/handoffs/${pendingHelmHandoff!.id}/task`,
      {
        title: "Should fail before approval",
        finish_condition: "Unreachable",
      },
    );
    expect(preHandoffTask.status).toBe(409);

    // HELM cannot read VECTOR's unapproved summary artifact via completion_artifact_id (403)
    const probeTask = await csrfRequest<{ id: string }>(page, "POST", "/api/chief/tasks", {
      title: `Pre-approval probe ${suffix}`,
      finish_condition: "Probe only",
    });
    expect([200, 201]).toContain(probeTask.status);
    try {
      const preHelmRead = await csrfRequest(
        page,
        "POST",
        `/api/chief/tasks/${probeTask.data.id}/complete`,
        {
          evidence: "Attempting to reference unapproved VECTOR artifact",
          artifact_id: vectorSummaryArtifactId,
        },
      );
      expect(preHelmRead.status).toBe(403);
    } finally {
      await csrfRequest(page, "DELETE", `/api/chief/tasks/${probeTask.data.id}`);
    }

    // -----------------------------------------------------------------------
    // 7. APPROVALS UI: approve VECTOR -> HELM share
    // -----------------------------------------------------------------------
    await appSheet.getByRole("button", { name: "Review the request" }).click();
    const helmApprovalPick = page.locator("button.pick", { hasText: employer });
    await expect(helmApprovalPick).toBeVisible();
    await helmApprovalPick.click();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(helmApprovalPick).toContainText("Approved");

    // -----------------------------------------------------------------------
    // 8. HELM UI: Handoffs -> Make a task -> Today/Next day -> Plan -> Accept -> Complete -> Reload
    // -----------------------------------------------------------------------
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Helm" }).click();
    await page.getByRole("navigation", { name: "Helm sections" }).getByRole("link", { name: "Handoffs" }).click();
    await expect(page.getByRole("heading", { name: "Handoffs", level: 1 })).toBeVisible();

    const handoffRow = page.locator("li.hm-handoff", { hasText: employer });
    await expect(handoffRow).toBeVisible();
    await handoffRow.getByRole("button", { name: "Make a task" }).click();

    const makeTaskDlg = page.getByRole("dialog", { name: "Make a task" });
    await expect(makeTaskDlg).toBeVisible();
    await makeTaskDlg.getByLabel("Task").fill(taskTitle);
    await makeTaskDlg.getByLabel("Done when").fill("Follow-up message sent and response logged");
    await makeTaskDlg.getByLabel("Due").fill(tomorrow);
    await makeTaskDlg.getByRole("button", { name: "Make task" }).click();
    await expect(makeTaskDlg).toBeHidden();
    await expect(handoffRow.getByRole("button", { name: "Open task" })).toBeVisible();

    // Go to Today; complete FirstRun if this is a fresh DB (Run 1)
    await page.getByRole("navigation", { name: "Helm sections" }).getByRole("link", { name: "Today" }).click();
    const firstRunHeading = page.getByRole("heading", {
      name: "What do you want done, and when can you work on it?",
      level: 1,
    });
    const nextDayBtn = page.getByRole("button", { name: "Next day" });
    await expect(firstRunHeading.or(nextDayBtn)).toBeVisible();

    if (await firstRunHeading.isVisible()) {
      await page.getByLabel("One goal").fill("Complete Phase 3 chain follow-up");
      await page.getByLabel("How will you see that you reached it?").fill("Follow-up sent and recorded");
      for (const dayName of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]) {
        await page.getByLabel(dayName).fill("4h");
      }
      await page.getByLabel("Your day starts at").fill("09:00");
      await page.getByRole("button", { name: "Set up my week" }).click();
      await expect(nextDayBtn).toBeVisible();
    }

    // Plan tomorrow (full 4h window regardless of local wall-clock time)
    await nextDayBtn.click();
    await expect(page.getByRole("button", { name: "Today", exact: true })).toBeVisible();

    const planBtn = page.getByRole("button", { name: /^(Plan this day|Replan|Look at the proposal)$/ });
    await expect(planBtn).toBeVisible();
    await planBtn.click();

    const replanDlg = page.getByRole("dialog", { name: /^(Plan|Replan) / });
    await expect(replanDlg).toBeVisible();
    const proposeBtn = replanDlg.getByRole("button", { name: "Propose a plan" });
    if (await proposeBtn.isVisible()) {
      await proposeBtn.click();
    }
    const acceptBtn = replanDlg.getByRole("button", { name: "Accept this plan" });
    await expect(acceptBtn).toBeVisible({ timeout: 15_000 });
    await acceptBtn.click();
    await expect(replanDlg).toBeHidden();

    // Complete our planned task via the Today outcome checkbox & CompleteDialog
    const outcomeList = page.locator("ol.hm-outcomes");
    await expect(outcomeList).toContainText(taskTitle);
    await page.getByRole("button", { name: `Complete ${taskTitle}` }).click();

    const completeDlg = page.getByRole("dialog", { name: "Complete this task" });
    await expect(completeDlg).toBeVisible();
    await completeDlg.getByLabel("What shows that it is done?").fill(evidenceText);
    await completeDlg.getByLabel("Time it took").fill("20m");
    await completeDlg.getByRole("button", { name: "Complete task" }).click();
    await expect(completeDlg).toBeHidden();

    await expect(outcomeList).toContainText(`Done: ${evidenceText}`);

    // Reload and verify completion & evidence persist in both UI and API
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("ol.hm-outcomes")).toContainText(`Done: ${evidenceText}`);

    const tasksResp = await apiGet<{
      items: Array<{ id: string; title: string; status: string; completion_evidence: string | null }>;
    }>(page, "/api/chief/tasks");
    expect(tasksResp.status).toBe(200);
    const doneTask = tasksResp.data.items.find((t) => t.title === taskTitle);
    expect(doneTask, `Expected completed task "${taskTitle}"`).toBeTruthy();
    expect(doneTask!.status).toBe("done");
    expect(doneTask!.completion_evidence).toBe(evidenceText);
  });
});
