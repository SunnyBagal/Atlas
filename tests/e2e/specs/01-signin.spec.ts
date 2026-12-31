import { expect, test } from "@playwright/test";
import { apiGet, resolveAccessToken } from "../support/helpers";

test.describe("Authentication & Session", () => {
  test("health is public, protected routes reject unauthenticated access, invalid token fails, valid token persists across reload", async ({
    page,
  }) => {
    const health = await apiGet<{ status: string; db: boolean }>(page, "/api/health");
    expect(health.status, "GET /api/health must be public (200)").toBe(200);
    expect(["ok", "degraded"]).toContain(health.data.status);

    const unauth = await apiGet(page, "/api/home");
    expect(unauth.status, "GET /api/home must reject unauthenticated calls with 401").toBe(401);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Sign in to Atlas", level: 1 })).toBeVisible();

    // Invalid token shows an error alert and stays unauthenticated
    await page.getByLabel("Access token").fill("definitely-invalid-token-e2e");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    const stillUnauth = await apiGet(page, "/api/session");
    expect(stillUnauth.status).toBe(401);

    // Valid token signs in through the UI
    const token = resolveAccessToken();
    await page.getByLabel("Access token").fill(token);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByRole("navigation", { name: "Workspaces" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Next", level: 1 })).toBeVisible();

    // Session survives full page reload
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("navigation", { name: "Workspaces" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Next", level: 1 })).toBeVisible();

    const session = await apiGet<{ csrf_token: string }>(page, "/api/session");
    expect(session.status).toBe(200);
    expect(session.data.csrf_token).toBeTruthy();
  });
});
