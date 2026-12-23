import { prepareWorkspace, signIn } from "../fixtures/workspace";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import pg from "pg";

test("department moves update both heads' queues and enable department booking", async ({ page }) => {
  const { workspaceId } = await prepareWorkspace();
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    const { rows: [raj] } = await owner.query(
      "SELECT id,version FROM memberships WHERE workspace_id = $1 AND display_name = 'Raj Mehta'", [workspaceId]);
    const { rows: [facilities] } = await owner.query(
      "SELECT id FROM departments WHERE workspace_id = $1 AND name = 'Facilities'", [workspaceId]);
    const dashboard = async (name: string) => {
      await signIn(page.request, name);
      const response = await page.request.get("/api/v1/dashboard");
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    expect((await dashboard("Mira Das")).counts.overdue).toBe(1);
    await signIn(page.request, "Samira Sen");
    const moved = await page.request.patch(`/api/v1/members/${raj.id}`, {
      headers: { origin: "http://localhost:3100", "Idempotency-Key": randomUUID() },
      data: { displayName: "Raj Mehta", departmentId: facilities.id, active: true, role: "head",
        appointHead: true, confirmRoleChange: true, expectedVersion: raj.version },
    });
    expect(moved.ok(), await moved.text()).toBe(true);
    expect((await dashboard("Mira Das")).counts.overdue).toBe(0);
    const current = await dashboard("Raj Mehta");
    expect(current.headAppointed).toBe(true);
    expect(current.counts.overdue).toBe(1);
    expect((await (await page.request.get("/api/v1/bookings")).json()).appointed).toBe(true);
  } finally { await owner.end(); }
});

test("role-based Home scopes counts and supports one-click return handoff", async ({ page }) => {
  await prepareWorkspace();
  await signIn(page.request, "Raj Mehta");
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "My equipment", exact: true })).toBeVisible();
  const allocated = page.getByRole("link", { name: /Allocated.*Personal.*1/ });
  await expect(allocated).toBeVisible();
  const returnLink = page.getByRole("link", { name: "Request return", exact: true });
  await expect(returnLink).toHaveAttribute("href", /\/custody\?item=.*&action=return/);
  await returnLink.click();
  await expect(page.getByRole("combobox", { name: "Action", exact: true })).toHaveValue("return");

  await page.getByRole("combobox", { name: "Action", exact: true }).selectOption("transfer");
  await expect(page.getByText("Choose a permitted recipient. An independent reviewer must approve before custody transfers.")).toBeVisible();
  const recipientOptions = await page.getByRole("combobox", { name: "Recipient", exact: true }).locator("option").allTextContents();
  expect(recipientOptions.some((text) => text.includes("Priya Shah"))).toBe(true);
  expect(recipientOptions.some((text) => text.includes("Raj Mehta"))).toBe(false);
  await page.getByRole("combobox", { name: "Recipient", exact: true }).selectOption({ label: "Priya Shah · Engineering" });
  await page.getByLabel("Reason", { exact: true }).fill("Handing off after studio demo.");
  await page.getByRole("button", { name: "Request handoff", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Handoff request sent for independent approval");

  await signIn(page.request, "Anika Rao");
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: /Repairs to review/ }).locator("strong")).toHaveText("1");
  await expect(page.getByRole("link", { name: /Audit findings to review/ }).locator("strong")).toHaveText("1");
  await expect(page.getByRole("link", { name: /Decisions for you/ }).locator("strong")).toHaveText("1");

  await signIn(page.request, "Samira Sen");
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Setup and blockers", exact: true })).toBeVisible();
  await expect(page.getByText("Studio equipment check")).toBeVisible();
});

test("mobile inventory renders compact cards with collapsed filters", async ({ page }) => {
  await prepareWorkspace();
  await signIn(page.request, "Raj Mehta");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/assets");
  await expect(page.getByRole("searchbox", { name: "Search assets" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Scan label", exact: true })).toBeVisible();
  const drawer = page.locator(".catalog-filter-drawer");
  await expect(drawer).not.toHaveAttribute("open", "");
  await expect(page.getByRole("list", { name: "Assets list" })).toBeVisible();
  await expect(page.locator(".inventory-table")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await drawer.locator("summary").click();
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("Allocated");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(/status=Allocated/);
  await expect(page.locator(".catalog-filter-drawer summary")).toContainText("Filters (1)");
});

test("inbox pagination reaches the 101st unread notification after newer items are read", async ({ page }) => {
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    const { workspaceId } = await prepareWorkspace();
    await signIn(page.request, "Raj Mehta");
    const { rows: [raj] } = await owner.query<{ id: string }>(
      "SELECT id FROM memberships WHERE workspace_id = $1 AND display_name = 'Raj Mehta'",
      [workspaceId],
    );
    const { rows: [seedEvent] } = await owner.query<{ id: string }>(
      "SELECT id FROM events WHERE workspace_id = $1 LIMIT 1",
      [workspaceId],
    );
    const values: string[] = [];
    const params: unknown[] = [workspaceId, raj.id, seedEvent.id];
    const base = Date.parse("2026-12-01T00:00:00Z");
    for (let i = 1; i <= 101; i++) {
      const idx = params.length + 1;
      const created = new Date(base + i * 60_000).toISOString();
      params.push(randomUUID(), `Alert ${i}`, `Body ${i}`, `test-alert-${i}`, created);
      values.push(`($${idx},$1,$2,$3,'alert',$${idx + 1},$${idx + 2},'/inbox',$${idx + 3},NULL,$${idx + 4},$${idx + 4})`);
    }
    await owner.query(
      `INSERT INTO notifications (id,workspace_id,recipient_id,event_id,kind,title,message,href,dedupe_key,read_at,created_at,updated_at) VALUES ${values.join(",")}`,
      params,
    );
    await page.goto("/inbox?filter=unread");
    await expect(page.getByText("101 unread notifications.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Alert 101", exact: true })).toBeVisible();
    const first = page.getByRole("listitem").filter({ hasText: "Alert 101" });
    await first.getByRole("button", { name: "Mark read", exact: true }).click();
    await expect(page.getByText("100 unread notifications.")).toBeVisible();

    await page.getByRole("link", { name: "Next page", exact: true }).click();
    await expect(page.getByRole("link", { name: "Alert 1", exact: true })).toBeVisible();

    await page.goto("/inbox");
    await page.getByRole("link", { name: "Next page", exact: true }).click();
    await expect(page.getByRole("link", { name: "Alert 51", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Next page", exact: true }).click();
    await expect(page.getByRole("link", { name: "Alert 1", exact: true })).toBeVisible();
  } finally {
    await owner.end();
  }
});
