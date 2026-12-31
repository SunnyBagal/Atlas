import { expect, test } from "@playwright/test";
import { apiGet, signInViaUI } from "../support/helpers";

test.describe("Cancellation & Approval gates", () => {
  test("run cancellation through the UI assistant stops cleanly without false success", async ({
    page,
  }) => {
    await signInViaUI(page);

    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Forge" }).click();
    const assistantBtn = page.getByRole("button", { name: "Assistant" });
    await expect(assistantBtn).toBeVisible();
    if ((await assistantBtn.getAttribute("aria-expanded")) !== "true") {
      await assistantBtn.click();
    }

    const composer = page.getByLabel("Message to Forge");
    await expect(composer).toBeVisible();
    await composer.fill("Walk me through broadcasting edge cases step by step.");
    await page.getByRole("button", { name: "Send" }).click();

    const stopBtn = page.getByRole("button", { name: "Stop" });
    await expect(stopBtn).toBeVisible({ timeout: 10_000 });
    await stopBtn.click();

    await expect(page.locator(".messages").getByText("Stopped.")).toBeVisible({ timeout: 10_000 });

    // Open trace drawer through UI and confirm cancelled status
    await page.getByRole("button", { name: "Show the trace" }).click();
    const runDialog = page.getByRole("dialog", { name: "Run" });
    await expect(runDialog).toBeVisible();
    await expect(runDialog).toContainText(/Cancelled|Stopped/i);
  });

  test("approval flow through UI: save work -> request share -> approve in inbox -> persists after reload", async ({
    page,
  }) => {
    const workTitle = `E2E Verified Evidence ${Date.now()}`;
    await signInViaUI(page);

    // 1. Navigate to Forge -> Projects and save an attempt as work via UI
    await page.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Forge" }).click();
    await page.getByRole("navigation", { name: "Forge sections" }).getByRole("link", { name: "Projects" }).click();
    await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();

    const saveAttemptBtn = page.getByRole("button", { name: "Save as work" }).first();
    await expect(
      saveAttemptBtn,
      "At least one passed attempt must be available to save as work",
    ).toBeVisible();
    await saveAttemptBtn.click();

    const saveDialog = page.getByRole("dialog", { name: "Save as work" });
    await expect(saveDialog).toBeVisible();
    await saveDialog.getByLabel("Title").fill(workTitle);
    await saveDialog.getByLabel(/^What it shows/).fill("Synthetic E2E verification artifact");
    await saveDialog.getByRole("button", { name: "Save work" }).click();
    await expect(saveDialog).toBeHidden();

    // 2. Request approval to share that exact artifact to Vector via UI
    const workItem = page.locator("li.work", { hasText: workTitle });
    await expect(workItem).toBeVisible();
    await workItem.getByRole("button", { name: "Share" }).click();

    const shareDialog = page.getByRole("dialog", { name: `Share "${workTitle}"` });
    await expect(shareDialog).toBeVisible();
    await shareDialog.getByRole("combobox", { name: /^Agent/ }).selectOption("vector");
    await shareDialog.getByLabel("Note for the agent").fill("Attach as verified PyTorch evidence");
    await shareDialog.getByRole("button", { name: "Request approval" }).click();
    await expect(shareDialog).toBeHidden();

    // 3. Open Approvals inbox via Workspaces nav and approve through UI
    await page
      .getByRole("navigation", { name: "Workspaces" })
      .getByRole("link", { name: /^Approvals/ })
      .click();

    const approvalPick = page.locator("button.pick", { hasText: workTitle });
    await expect(approvalPick).toBeVisible();
    await approvalPick.click();

    await expect(page.getByRole("heading", { name: "Exactly what will be sent", level: 2 })).toBeVisible();
    await page.getByLabel("Note (optional)").fill("Approved in Playwright E2E");
    await page.getByRole("button", { name: "Approve", exact: true }).click();

    // Approve button must disappear once decided and status must reflect approved
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await expect(approvalPick).toContainText("Approved");

    // 4. On live backend, reload and verify decision persists in UI + read-only API
    if (!process.env.ATLAS_FIXTURE_MODE) {
      await page.reload({ waitUntil: "domcontentloaded" });
      const reloadedPick = page.locator("button.pick", { hasText: workTitle });
      await expect(reloadedPick).toBeVisible();
      await expect(reloadedPick).toContainText("Approved");

      const artifactsApi = await apiGet<{
        items: Array<{ id: string; title: string }>;
      }>(page, "/api/artifacts?agent=forge");
      expect(artifactsApi.status).toBe(200);
      const savedArtifact = artifactsApi.data.items.find((a) => a.title === workTitle);
      expect(savedArtifact, `Artifact "${workTitle}" must exist in GET /api/artifacts?agent=forge`).toBeTruthy();

      const approvedApi = await apiGet<{
        items: Array<{ title: string; status: string; affected?: string[] }>;
      }>(page, "/api/approvals?status=approved");
      expect(approvedApi.status).toBe(200);
      expect(
        approvedApi.data.items.some(
          (a) =>
            a.status === "approved" &&
            (a.affected?.includes(savedArtifact!.id) || a.title.includes(workTitle)),
        ),
        "Approved handoff for the created artifact must persist in GET /api/approvals?status=approved",
      ).toBe(true);
    }
  });
});
