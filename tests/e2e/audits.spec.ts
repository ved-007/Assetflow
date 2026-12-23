import { prepareWorkspace, signIn } from "../fixtures/workspace";
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import pg from "pg";

const origin = "http://localhost:3100";
function command(request: APIRequestContext, route: string, data: object, method = "POST") {
  return request.fetch(`/api/v1/${route}`, { method, data, headers: { origin, "Idempotency-Key": randomUUID() } });
}
async function change(page: Page, name: string) {
  await signIn(page.request, name);
}

test("audit snapshot requires fresh evidence, applies confirmed loss once, and locks the report", async ({ page }) => {
  test.setTimeout(60_000);
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    const { laptop } = await prepareWorkspace();
    await signIn(page.request);
    await change(page, "Samira Sen");
    await page.goto("/audits");
    await expect(page.getByRole("link", { name: "Studio equipment check" })).toBeVisible();
    await page.getByRole("button", { name: "Schedule audit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Schedule audit" });
    await form.getByLabel("Audit name").fill("Engineering trace audit");
    await form.getByRole("combobox", { name: "Department", exact: true }).selectOption({ label: "Engineering" });
    await form.getByRole("checkbox", { name: "Raj Mehta", exact: true }).check();
    await form.getByRole("button", { name: "Schedule audit", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Engineering trace audit", exact: true })).toBeVisible();
    const cycle = page.url().split("/").at(-1)!;
    const data = async () => {
      const result = await page.request.get(`/api/v1/audits/${cycle}`);
      expect(result.status(), await result.text()).toBe(200);
      return result.json();
    };
    const first = await data();
    expect(first.cycle.state).toBe("open");
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({ asset_id: laptop, expected_holder: "Priya Shah", observed: null });
    const observe = (version: number) => command(page.request, `audits/${cycle}/items/${laptop}`, {
      observed: "missing", notes: "Checked the storage and sign-out station.", expectedVersion: version,
    }, "PUT");
    const close = () => command(page.request, `audits/${cycle}/close`, { expectedVersion: 2 });
    expect((await observe(1)).status()).toBe(403);
    expect((await close()).status()).toBe(409);

    await change(page, "Raj Mehta");
    await page.goto(`/audits/${cycle}`);
    await page.getByRole("button", { name: "Record check", exact: true }).click();
    const observation = page.getByRole("dialog", { name: "Record observation" });
    await observation.getByRole("combobox", { name: "Observation", exact: true }).selectOption("missing");
    await observation.getByLabel("Notes", { exact: true }).fill("Checked the storage and sign-out station.");
    await observation.getByRole("button", { name: "Save observation", exact: true }).click();
    await expect(page.getByRole("button", { name: "Record check", exact: true })).toBeVisible();

    await change(page, "Anika Rao");
    let report = await data();
    const finding = (id: string) => command(page.request, `findings/${id}/decision`, {
      decision: "confirmed", reason: "Verified the storage check and custody record.", expectedVersion: 1,
    });
    const firstApproval = await finding(report.findings[0].id);
    expect(firstApproval.status(), await firstApproval.text()).toBe(200);
    const asset = (await (await page.request.get(`/api/v1/assets/${laptop}`)).json()).asset;
    const changed = await command(page.request, `assets/${laptop}`, {
      name: asset.name, categoryId: asset.category_id, departmentId: asset.home_department_id,
      location: "Engineering lab", condition: asset.condition, acquiredOn: asset.acquired_on, bookable: false, expectedVersion: asset.version,
    }, "PATCH");
    expect(changed.status(), await changed.text()).toBe(200);

    await change(page, "Samira Sen");
    const stale = await close();
    expect(stale.status(), await stale.text()).toBe(409);
    expect((await stale.json()).error.code).toBe("AUDIT_REINSPECTION_REQUIRED");
    await change(page, "Raj Mehta");
    const reversal = await command(page.request, `audits/${cycle}/items/${laptop}`, {
      observed: "verified", observedLocation: first.items[0].expected_location, expectedVersion: 2,
    }, "PUT");
    expect(reversal.status(), await reversal.text()).toBe(200);
    await change(page, "Samira Sen");
    const history = await data();
    expect(history.items[0].revisions[0].reviews[0]).toMatchObject({ kind: "missing", state: "confirmed" });
    expect(history.findings[0]).toMatchObject({ kind: "reversal", state: "pending" });
    expect((await close()).status()).toBe(409);
    await change(page, "Raj Mehta");
    const reinspected = await observe(3);
    expect(reinspected.status(), await reinspected.text()).toBe(200);
    await change(page, "Dev Iyer");
    report = await data();
    expect(report.findings).toHaveLength(1);
    expect(report.items[0].expected_location).toEqual(first.items[0].expected_location);
    const review = await finding(report.findings[0].id);
    expect(review.status(), await review.text()).toBe(200);

    await change(page, "Samira Sen");
    const complete = await close();
    expect(complete.status(), await complete.text()).toBe(200);
    await page.goto(`/audits/${cycle}`);
    await expect(page.getByText("Closed", { exact: true })).toBeVisible();
    const csv = await page.request.get(`/api/v1/audits/${cycle}/export`);
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain('"AF-0114"');
    expect((await close()).status()).toBe(409);
    const correction = await command(page.request, `audits/${cycle}/corrections`, { expectedVersion: 3, reason: "Attached the signed register to the inspection file." });
    expect(correction.status(), await correction.text()).toBe(201);
    const { rows: [lost] } = await owner.query("SELECT lifecycle FROM assets WHERE id = $1", [laptop]);
    expect(lost.lifecycle).toBe("lost");
    expect((await owner.query("SELECT end_reason FROM assignments WHERE asset_id = $1", [laptop])).rows).toEqual([{ end_reason: "asset_lost" }]);
    expect((await owner.query("SELECT id FROM events WHERE entity_id = $1 AND action = 'asset.lose'", [laptop])).rows).toHaveLength(1);
    await expect(owner.query("UPDATE audit_items SET notes = 'changed after closure' WHERE cycle_id = $1", [cycle])).rejects.toMatchObject({ code: "23514" });
  } finally {
    await owner.end();
  }
});
