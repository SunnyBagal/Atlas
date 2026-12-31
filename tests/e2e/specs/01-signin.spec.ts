import { expect, test } from "@playwright/test";
import { BASE_URL, signInViaUI } from "../support/helpers";

test.describe("Authentication & Session", () => {
  test("health is public, protected routes reject unauthenticated access, invalid token fails, valid token persists across reload", async ({
    page,
  }) => {
    const health = await page.request.get(`${BASE_URL}/api/health`);
    expect(health.status(), "GET /api/health should be public (200)").toBe(200);
    const healthBody = (await health.json()) as { status: string; db: boolean };
    expect(["ok", "degraded"]).toContain(healthBody.status);

    const unauth = await page.request.get(`${BASE_URL}/api/home`);
    expect(unauth.status(), "GET /api/home must reject unauthenticated calls with 401").toBe(401);

    await page.goto("/", { waitUntil: "domcontentloaded" });

    // Invalid token should show an error and stay unauthenticated
    const tokenInput = page
      .getByLabel(/access token|token/i)
      .or(page.getByPlaceholder(/token/i))
      .or(page.locator('input[type="password"], input[name="token"]'))
      .first();
    await expect(tokenInput).toBeVisible();
    await tokenInput.fill("definitely-invalid-token-e2e");
    await page.getByRole("button", { name: /sign in|unlock|continue|connect/i }).first().click();

    await expect(
      page.getByRole("alert").or(page.getByText(/invalid|unauthorized|rejected|failed/i)).first(),
    ).toBeVisible();

    // Valid sign-in
    const { csrfToken } = await signInViaUI(page);
    expect(csrfToken).toBeTruthy();

    // Main app shell visible
    await expect(page.getByRole("navigation").first()).toBeVisible();

    // Session survives reload
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("navigation").first()).toBeVisible();
    const afterReload = await page.request.get(`${BASE_URL}/api/session`);
    expect(afterReload.status()).toBe(200);
  });
});
