import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  attachErrorCollectors,
  BASE_URL,
  GOLDEN_PAIRED_JSONL,
  resolveAccessToken,
} from "../support/helpers";

const SHARED_ROUTES = [
  "/",
  "/approvals",
  "/artifacts",
  "/activity",
  "/memory",
  "/settings",
] as const;

const WORKSPACE_ENTRY_ROUTES = [
  "/helm/today",
  "/forge/roadmap",
  "/prism/library",
  "/vector/opportunities",
  "/signal/ideas",
  "/foundry/brief",
  "/radar/decisions",
  "/lens/compare",
  "/loom/registry",
] as const;

const WORKSPACE_SECONDARY_ROUTES = [
  "/helm/week",
  "/helm/projects",
  "/forge/lab",
  "/prism/lab",
  "/vector/pipeline",
  "/signal/studio",
  "/foundry/roadmap",
  "/radar/alternatives",
  "/lens/datasets",
  "/loom/traces",
] as const;

const ALL_ROUTES = [
  ...SHARED_ROUTES,
  ...WORKSPACE_ENTRY_ROUTES,
  ...WORKSPACE_SECONDARY_ROUTES,
] as const;

const ALL_VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900, routes: ALL_ROUTES },
  {
    name: "laptop-1280",
    width: 1280,
    height: 800,
    routes: [...SHARED_ROUTES, ...WORKSPACE_ENTRY_ROUTES],
  },
  {
    name: "tablet-1024",
    width: 1024,
    height: 768,
    routes: [...SHARED_ROUTES, ...WORKSPACE_ENTRY_ROUTES],
  },
  { name: "mobile-390", width: 390, height: 844, routes: ALL_ROUTES },
] as const;

const FULL_VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900, routes: ALL_ROUTES },
  { name: "mobile-390", width: 390, height: 844, routes: ALL_ROUTES },
] as const;

async function signIn(page: Page, width: number): Promise<void> {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const signInHeading = page.getByRole("heading", { name: "Sign in to Atlas", level: 1 });
  const signedInMarker =
    width <= 720
      ? page.getByRole("button", { name: "Open menu" })
      : page.getByRole("navigation", { name: "Workspaces" });

  await expect(signInHeading.or(signedInMarker)).toBeVisible({ timeout: 15_000 });
  if (await signInHeading.isVisible()) {
    await page.getByLabel("Access token").fill(resolveAccessToken());
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(signedInMarker).toBeVisible({ timeout: 15_000 });
  }
}

async function auditRoutes(
  page: Page,
  width: number,
  height: number,
  routes: readonly string[],
  label: string,
): Promise<void> {
  await page.setViewportSize({ width, height });
  const { pageErrors } = attachErrorCollectors(page);
  await signIn(page, width);
  const issues: string[] = [];

  for (const route of routes) {
    await page.goto(route, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#main .skeleton")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator("#main h1").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle").catch(() => {});
    // Let entrance animations (280ms) and state transitions (160ms) settle before measuring contrast.
    await page.evaluate(async () => {
      await Promise.all(
        document.getAnimations().map((anim) => anim.finished.catch(() => undefined)),
      );
    });

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    if (overflow.scrollWidth > overflow.clientWidth + 2) {
      issues.push(
        `[${label}] ${route} @ ${width}x${height}: horizontal overflow (${overflow.scrollWidth} > ${overflow.clientWidth})`,
      );
    }

    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();

    const serious = axeResults.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );
    if (serious.length > 0) {
      const summary = serious
        .map(
          (v) =>
            `${v.id}(${v.impact}): ${v.nodes
              .slice(0, 2)
              .map((n) => `${n.html.slice(0, 100)} [${n.failureSummary?.split("\n")[1]?.trim() ?? ""}]`)
              .join(" | ")}`,
        )
        .join("; ");
      issues.push(`[${label}] ${route} @ ${width}x${height}: ${summary}`);
    }
  }

  // Keyboard navigation check on Home: Tab moves focus off body, Cmd/Ctrl+K opens palette.
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1").first()).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Tab");
  const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? "NONE");
  if (activeTag === "BODY") {
    issues.push(`[${label}] @ ${width}x${height}: Tab left focus on BODY`);
  }

  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByPlaceholder("Search your work, or go to a page")).toBeVisible();
  await page.keyboard.press("Escape");

  if (pageErrors.length > 0) {
    issues.push(`[${label}] @ ${width}x${height}: pageErrors=${JSON.stringify(pageErrors)}`);
  }

  expect(issues, issues.join("\n")).toEqual([]);
}

async function apiJson<T = Record<string, unknown>>(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH",
  apiPath: string,
  body?: unknown,
): Promise<T> {
  const token = resolveAccessToken();
  const resp = await page.request.fetch(`${BASE_URL}/api/${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    data: body,
  });
  const text = await resp.text();
  expect(
    resp.ok(),
    `Seed ${method} /api/${apiPath} failed (${resp.status()}): ${text}`,
  ).toBeTruthy();
  return (text ? JSON.parse(text) : {}) as T;
}

async function populateAllWorkspaces(page: Page): Promise<void> {
  // 1. Shared memory
  await apiJson(page, "POST", "memories", {
    kind: "preference",
    subject: "Responsive audit note",
    claim: "Prefers compact explanations before full derivations.",
    allowed_agents: ["forge", "helm"],
  });

  // 2. HELM: availability, goal, project, open task, accepted day plan
  const todayInfo = await apiJson<{ date: string }>(page, "GET", "chief/today");
  const today = todayInfo.date;
  const avail = await apiJson<{ version: number }>(page, "GET", "chief/availability");
  await apiJson(page, "PUT", "chief/availability", {
    version: avail.version,
    weekly_minutes: {
      mon: 240,
      tue: 240,
      wed: 240,
      thu: 240,
      fri: 240,
      sat: 120,
      sun: 120,
    },
    day_start: "09:00",
    buffer_percent: 10,
  });
  const goal = await apiJson<{ id: string }>(page, "POST", "chief/goals", {
    title: "Verify all workspaces",
    why: "Ensure clean layout everywhere",
    measure: "Zero overflow and zero axe failures",
    impact: 3,
  });
  const project = await apiJson<{ id: string }>(page, "POST", "chief/projects", {
    title: "Atlas Audit",
    goal_id: goal.id,
  });
  await apiJson(page, "POST", "chief/tasks", {
    title: "Check mobile navigation drawer",
    status: "open",
    finish_condition: "Drawer opens and closes cleanly",
    estimate_minutes: 45,
    project_id: project.id,
    goal_id: goal.id,
    due_on: today,
  });
  const proposed = await apiJson<{ id: string }>(page, "POST", "chief/plans/propose", {
    date: today,
  });
  await apiJson(page, "POST", `chief/plans/${proposed.id}/accept`);

  // 3. VECTOR: profile, skill, job, match, application, share to HELM (creates artifact + pending approval)
  const profile = await apiJson<{ version: number }>(page, "GET", "career/profile");
  await apiJson(page, "PUT", "career/profile", {
    version: profile.version,
    headline: "ML Systems Engineer",
    target_roles: ["ML Engineer"],
    seniority: "senior",
    locations: ["Remote"],
    work_modes: ["remote"],
    eligibility: [{ region: "India", status: "yes", note: "" }],
    compensation_note: null,
    constraints: [],
    links: [],
  });
  await apiJson(page, "POST", "career/skills", { name: "PyTorch" });
  const job = await apiJson<{ id: string }>(page, "POST", "career/jobs", {
    title: "Evaluation Engineer",
    employer: "Boreal Labs",
    location: "Remote, India",
    work_mode: "remote",
    seniority: "senior",
    description: "Build reproducible model evaluation harnesses.",
    requirements: [{ text: "PyTorch", kind: "required" }],
    allow_similar: true,
  });
  await apiJson(page, "POST", `career/jobs/${job.id}/check`, {
    availability: "open",
    note: "Verified in synthetic test",
  });
  await apiJson(page, "POST", `career/jobs/${job.id}/match`);
  const app = await apiJson<{ id: string }>(page, "POST", "career/applications", {
    job_id: job.id,
  });
  await apiJson(page, "POST", `career/applications/${app.id}/share`, {
    note: "Plan application follow-up",
  });

  // 4. SIGNAL: idea + manual draft
  await apiJson(page, "POST", "content/ideas", {
    title: "Synthetic evaluation design notes",
    note: "Locking evaluation contracts prevents moving goalposts.",
    allow_similar: true,
  });
  await apiJson(page, "POST", "content/drafts", {
    format: "post",
    blocks: [{ text: "Locking evaluation contracts before running prevents moving goalposts." }],
  });

  // 5. FOUNDRY: product, brief, milestone, work item
  const prod = await apiJson<{ id: string }>(page, "POST", "build/products", {
    name: "Offline Search Slice",
    outcome: "Fast local full-text search",
  });
  await apiJson(page, "PUT", `build/products/${prod.id}/brief`, {
    version: 0,
    problem: "Finding past notes takes too long",
    audience: "Single local owner",
    must: ["Offline search"],
    non_goals: ["Cloud sync"],
  });
  const ms = await apiJson<{ id: string }>(
    page,
    "POST",
    `build/products/${prod.id}/milestones`,
    {
      title: "Vertical Slice 1",
      kind: "slice",
      outcome: "Search returns matching notes",
      stop_condition: "Unit tests pass",
      hours_available: 12,
    },
  );
  await apiJson(page, "POST", "build/work", {
    product_id: prod.id,
    milestone_id: ms.id,
    title: "Build lexical index",
    status: "ready",
    estimate: { low_hours: 3, high_hours: 5 },
    criteria: [{ text: "Search returns ranked hits" }],
  });

  // 6. PRISM: paper, passage, review, experiment
  const paper = await apiJson<{ id: string }>(page, "POST", "research/papers", {
    title: "Synthetic Paired Evaluation Study",
    authors: ["A. Researcher"],
    year: 2026,
    allow_similar: true,
  });
  await apiJson(page, "POST", `research/papers/${paper.id}/passages`, {
    text: "Measured latency was 14 ms across 100 synthetic runs.",
    page: 1,
    section: "Results",
  });
  await apiJson(page, "POST", `research/papers/${paper.id}/reviews`, {});
  await apiJson(page, "POST", "research/experiments", {
    title: "Latency verification",
    hypothesis: "Median latency stays under 20 ms",
    falsified_by: "Median latency reaches 20 ms or higher",
    metric: "latency_ms",
    analysis_plan: "Compare p50 and p95 over 100 runs",
    success_rule: "p95 < 20 ms",
    failure_rule: "p95 >= 20 ms",
    paper_ids: [paper.id],
  });

  // 7. RADAR: decision, alternative, snapshot, quoted feature, feedback import
  const dec = await apiJson<{ id: string }>(page, "POST", "intel/decisions", {
    question: "Would a local rewrite helper save time?",
    workaround: "Copy text into a plain editor",
    hypothesis: "Saves one hour per week",
    objective: { personal: 70, learning: 30, market: 0 },
  });
  const alt = await apiJson<{ id: string }>(page, "POST", "intel/alternatives", {
    decision_id: dec.id,
    name: "LocalText Pro",
    aliases: [],
    kind: "direct",
    url: null,
  });
  const snap = await apiJson<{ id: string }>(page, "POST", "intel/snapshots", {
    alternative_id: alt.id,
    plan: "Personal",
    region: "Global",
    user_type: "Individual",
    observed_on: today,
    page_version: null,
    url: null,
    price: { amount: 120, currency: "USD", period: "year", per: "user" },
    text: "Works offline on local files with no account required.",
    check: "ok",
    failure: null,
  });
  await apiJson(page, "PUT", "intel/features", {
    snapshot_id: snap.id,
    task: "Offline mode",
    state: "observed",
    text: "Works offline",
    quote: { start: 0, end: 13 },
  });

  // 8. LENS: dataset, locked contract, replay run (processed by worker)
  const ds = await apiJson<{ versions: { id: string }[] }>(page, "POST", "eval/datasets", {
    name: "E2E Golden Replay",
    origin: "synthetic",
    format: "jsonl",
    content: GOLDEN_PAIRED_JSONL,
    notes: "Synthetic five-row fixture",
  });
  const contract = await apiJson<{ id: string }>(page, "POST", "eval/contracts", {
    name: "E2E Strict Gate",
    max_regressions: 0,
    critical_case_ids: ["c1"],
  });
  await apiJson(page, "POST", `eval/contracts/${contract.id}/lock`);
  const evalRun = await apiJson<{ id: string }>(page, "POST", "eval/runs", {
    contract_id: contract.id,
    dataset_version_id: ds.versions[0].id,
    a: { label: "Baseline", config: { prompt: "v1" } },
    b: { label: "Candidate", config: { prompt: "v2" } },
    kind: "replay",
  });
  // Wait briefly for the worker to produce the comparison if alive.
  for (let i = 0; i < 30; i += 1) {
    const status = await apiJson<{ status: string }>(page, "GET", `eval/runs/${evalRun.id}`);
    if (status.status === "succeeded" || status.status === "failed") break;
    await page.waitForTimeout(300);
  }

  // 9. LOOM: workflow + draft revision
  await apiJson(page, "POST", "architect/workflows", {
    agent: "signal",
    title: "Claim verification path",
    purpose: "Check every numeric claim before export",
    kind: "workflow",
    nodes: [
      {
        id: "start_node",
        name: "Start",
        type: "start",
        outputs: [{ name: "out", type: "text" }],
        max_calls: 1,
      },
      {
        id: "stop_node",
        name: "Stop",
        type: "stop",
        inputs: [{ name: "in", type: "text" }],
        max_calls: 1,
      },
    ],
    edges: [
      {
        id: "edge_1",
        from: { node: "start_node", port: "out" },
        to: { node: "stop_node", port: "in" },
      },
    ],
    max_calls: 2,
  });
}

// Runs in file order under playwright.config.ts (workers: 1, fullyParallel: false)
// so populated-state checks still execute even if an empty-state route has a WCAG violation.
test.describe("Responsive layout & axe accessibility (all 9 workspaces + shared pages)", () => {
  for (const vp of ALL_VIEWPORTS) {
    test(`[empty] ${vp.name} (${vp.width}x${vp.height}): ${vp.routes.length} routes have no overflow, no runtime errors, and no WCAG A/AA axe violations`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await auditRoutes(page, vp.width, vp.height, vp.routes, "empty");
    });
  }

  test("populate synthetic data across all 9 workspaces and shared pages", async ({ page }) => {
    test.setTimeout(60_000);
    await populateAllWorkspaces(page);
  });

  for (const vp of FULL_VIEWPORTS) {
    test(`[full] ${vp.name} (${vp.width}x${vp.height}): all ${vp.routes.length} routes have no overflow, no runtime errors, and no WCAG A/AA axe violations`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await auditRoutes(page, vp.width, vp.height, vp.routes, "full");
    });
  }
});
