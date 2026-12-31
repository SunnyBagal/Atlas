import { expect, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

export const BASE_URL = process.env.ATLAS_BASE_URL ?? "http://localhost:5183";

export const GOLDEN_PAIRED_JSONL =
  [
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

/**
 * Signs in through the real SignIn form when the app is behind the session gate.
 * Uses only the exact accessible names rendered by apps/web/src/app/app.tsx.
 */
export async function signInViaUI(page: Page): Promise<void> {
  await page.goto("/", { waitUntil: "domcontentloaded" });

  // Wait for either the SignIn heading (live API unauthenticated) or the main Home heading (fixture mode / already authenticated).
  const signInHeading = page.getByRole("heading", { name: "Sign in to Atlas", level: 1 });
  const homeHeading = page.getByRole("heading", { name: "Next", level: 1 });
  await expect(signInHeading.or(homeHeading)).toBeVisible({ timeout: 15_000 });

  if (await signInHeading.isVisible()) {
    const token = resolveAccessToken();
    await page.getByLabel("Access token").fill(token);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(homeHeading).toBeVisible({ timeout: 15_000 });
  }
}

/**
 * Read-only GET helper for asserting persisted backend state after UI actions.
 * Never use for user mutations; all user steps must be driven through the UI.
 */
export async function apiGet<T = unknown>(
  page: Page,
  apiPath: string,
): Promise<{ status: number; data: T }> {
  const resp = await page.request.get(`${BASE_URL}${apiPath}`);
  const text = await resp.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // keep raw text
  }
  return { status: resp.status(), data: parsed as T };
}

/** Replaces the full document inside CodeMirror 6 without triggering auto-indent/bracket mangling. */
export async function replaceCodeMirror(page: Page, editor: Locator, code: string): Promise<void> {
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText(code);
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
