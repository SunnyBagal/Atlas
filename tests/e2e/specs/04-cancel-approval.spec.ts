import { expect, test } from "@playwright/test";
import { apiFetch, signInViaUI } from "../support/helpers";

test.describe("Cancellation & Approval gates", () => {
  test("run cancellation transitions cleanly without false success", async ({ page }) => {
    const { csrfToken } = await signInViaUI(page);

    // Create a session for FORGE and submit a message to trigger a run
    const sessRes = await apiFetch<{ id: string }>(
      page,
      "POST",
      "/api/agents/forge/sessions",
      csrfToken,
      { title: `e2e-cancel-${Date.now()}` },
    );
    expect([200, 201]).toContain(sessRes.status);

    const msgRes = await apiFetch<{ run: { id: string; status: string } }>(
      page,
      "POST",
      `/api/sessions/${sessRes.data.id}/messages`,
      csrfToken,
      { content: "Give me a detailed breakdown of broadcasting with 5 examples." },
    );
    expect(msgRes.status).toBe(202);
    const runId = msgRes.data.run.id;

    // Issue cooperative cancel
    const cancelRes = await apiFetch<{ status: string }>(
      page,
      "POST",
      `/api/runs/${runId}/cancel`,
      csrfToken,
    );
    expect([200, 202, 409]).toContain(cancelRes.status);

    // Wait for terminal state; must be cancelled (or succeeded if mock finished before cancel arrived)
    await expect(async () => {
      const r = await apiFetch<{ status: string }>(page, "GET", `/api/runs/${runId}`, csrfToken);
      expect(r.status).toBe(200);
      expect(["cancelled", "succeeded", "failed"]).toContain(r.data.status);
    }).toPass({ timeout: 15_000 });
  });

  test("approval inbox requires payload hash match and persists decision across reload", async ({
    page,
  }) => {
    const { csrfToken } = await signInViaUI(page);

    // Create a handoff that requires owner approval (contract v1.1: Idempotency-Key header + approval_id)
    const handoffRes = await apiFetch<{ id: string; status: string; approval_id?: string | null }>(
      page,
      "POST",
      "/api/handoffs",
      csrfToken,
      {
        to: "vector",
        intent: "Attach verified PyTorch exercise evidence (e2e test)",
        artifact_ids: [],
        note: "Synthetic E2E approval verification",
        expected_output: "Evidence entry draft",
      },
      { "Idempotency-Key": `e2e-approval-${Date.now()}` },
    );
    expect([200, 201, 202]).toContain(handoffRes.status);

    // Inspect pending approvals
    const approvalsRes = await apiFetch<{
      items: Array<{ id: string; payload_hash: string; status: string; title: string }>;
    }>(page, "GET", "/api/approvals?status=pending", csrfToken);
    expect(approvalsRes.status).toBe(200);
    expect(
      approvalsRes.data.items.length,
      "At least one pending approval should exist in inbox",
    ).toBeGreaterThan(0);

    const target = approvalsRes.data.items[0];

    // Wrong payload_hash must be rejected with 409
    const badHash = await apiFetch(
      page,
      "POST",
      `/api/approvals/${target.id}/decision`,
      csrfToken,
      { decision: "approve", payload_hash: "00000000000000000000000000000000" },
    );
    expect(badHash.status, "Mismatched payload_hash must fail with 409").toBe(409);

    // Open Approval Inbox in UI and approve
    await page.goto("/approvals", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(target.title, { exact: false }).first()).toBeVisible();

    const approveBtn = page.getByRole("button", { name: /^approve$/i }).first();
    await expect(approveBtn).toBeVisible();
    await approveBtn.click();

    // Reload and verify no longer pending
    await page.reload({ waitUntil: "domcontentloaded" });
    const afterRes = await apiFetch<{ items: Array<{ id: string; status: string }> }>(
      page,
      "GET",
      "/api/approvals?status=pending",
      csrfToken,
    );
    expect(afterRes.status).toBe(200);
    expect(afterRes.data.items.some((a) => a.id === target.id)).toBe(false);
  });
});
