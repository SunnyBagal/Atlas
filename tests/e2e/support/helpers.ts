import { expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

export const BASE_URL = process.env.ATLAS_BASE_URL ?? "http://localhost:5183";

export const GOLDEN_PAIRED_JSONL = [
  '{"id":"c1","expected":1,"a":1,"b":0}',
  '{"id":"c2","expected":0,"a":1,"b":0}',
  '{"id":"c3","expected":1,"a":1,"b":1}',
  '{"id":"c4","expected":0,"a":1,"b":1}',
  '{"id":"c5","expected":1,"a":null,"b":1}',
].join("\n") + "\n";

export const GOLDEN_EXPECTED = {
  eligible: 5,
  passes_a: 2,
  passes_b: 3,
  matched: 4,
  matched_delta_pp: 0,
  counts: {
    regressed: 1,
    improved: 1,
    both_pass: 1,
    both_fail: 1,
    unmatched: 1,
  },
};

export function resolveAccessToken(): string {
  if (process.env.ATLAS_TOKEN) {
    return process.env.ATLAS_TOKEN.trim();
  }
  const tokenPath = path.resolve(process.cwd(), "../../.data/token");
  if (fs.existsSync(tokenPath)) {
    return fs.readFileSync(tokenPath, "utf-8").trim();
  }
  throw new Error(
    `No access token found: set ATLAS_TOKEN or start the API to generate ${tokenPath}`,
  );
}

export async function signInViaUI(page: Page): Promise<{ csrfToken: string }> {
  const token = resolveAccessToken();
  await page.goto("/", { waitUntil: "domcontentloaded" });

  // Check if already authenticated
  const existingSession = await page.request.get(`${BASE_URL}/api/session`);
  if (existingSession.ok()) {
    const body = (await existingSession.json()) as { csrf_token: string };
    return { csrfToken: body.csrf_token };
  }

  // Locate sign-in token input and submit button by semantic role/label/placeholder
  const tokenInput = page
    .getByLabel(/access token|token/i)
    .or(page.getByPlaceholder(/token/i))
    .or(page.locator('input[type="password"], input[name="token"]'))
    .first();
  await expect(tokenInput, "Sign-in token input should be visible").toBeVisible();
  await tokenInput.fill(token);

  const submitBtn = page
    .getByRole("button", { name: /sign in|unlock|continue|connect/i })
    .first();
  await expect(submitBtn, "Sign-in submit button should be visible").toBeVisible();
  await submitBtn.click();

  await expect(async () => {
    const res = await page.request.get(`${BASE_URL}/api/session`);
    expect(res.ok()).toBe(true);
  }).toPass({ timeout: 10_000 });

  const sessionRes = await page.request.get(`${BASE_URL}/api/session`);
  const sessionBody = (await sessionRes.json()) as { csrf_token: string };
  return { csrfToken: sessionBody.csrf_token };
}

export async function apiFetch<T = unknown>(
  page: Page,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  apiPath: string,
  csrfToken: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
  if (method !== "GET") {
    headers["X-CSRF-Token"] = csrfToken;
  }
  const resp = await page.request.fetch(`${BASE_URL}${apiPath}`, {
    method,
    headers,
    data: body,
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

export function attachErrorCollectors(page: Page): {
  pageErrors: string[];
  consoleErrors: string[];
} {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  return { pageErrors, consoleErrors };
}
