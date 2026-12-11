import { prepareWorkspace, signIn } from "../fixtures/workspace";
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import pg from "pg";

const origin = "http://localhost:3100";
function write(request: APIRequestContext, path: string, data: object) {
  return request.post(`/api/v1/${path}`, { data, headers: { origin, "Idempotency-Key": randomUUID() } });
}

async function switchActor(page: Page, name: string) {
  await signIn(page.request, name);
}

test("repair review serializes with bookings and a technician restores availability or custody", async ({ page }) => {
  test.setTimeout(60_000);
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    const { workspaceId: workspace, laptop } = await prepareWorkspace();
    await signIn(page.request);
    const { rows: [room] } = await owner.query<{ id: string; day: string }>(`
      SELECT a.id,(b.starts_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day
      FROM assets a JOIN bookings b ON b.asset_id = a.id WHERE a.workspace_id = $1 AND a.tag = 'AF-0130' AND b.starts_at > now()
    `, [workspace]);
    const { rows: [raj] } = await owner.query<{ id: string }>("SELECT id FROM memberships WHERE workspace_id = $1 AND display_name = 'Raj Mehta'", [workspace]);
    const transition = (id: string, data: object) => write(page.request, `repairs/${id}/transitions`, data);
    const status = async (id: string) => (await (await page.request.get(`/api/v1/assets/${id}`)).json()).asset.status;
    const book = (start: string, end: string) => write(page.request, "bookings", {
      assetId: room.id, startsAt: `${room.day}T${start}:00+05:30`, endsAt: `${room.day}T${end}:00+05:30`,
    });

    await page.goto(`/maintenance?asset=${room.id}&report=1`);
    await page.getByLabel("Issue description").fill("The room display intermittently loses input.");
    const customPicker = await page.evaluate(() => CSS.supports("appearance: base-select") && CSS.supports("selector(select::picker(select))"));
    if (customPicker) {
      const report = page.getByRole("dialog", { name: "Report an issue" });
      const asset = report.getByRole("combobox", { name: "Asset", exact: true });
      await asset.click();
      await expect(report.locator("select:open")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(report.locator("select:open")).toHaveCount(0);
      await expect(report).toBeVisible();
      await expect(asset).toBeFocused();
      await expect(report.getByLabel("Issue description")).toHaveValue("The room display intermittently loses input.");
    }
    await page.getByRole("button", { name: "Send report", exact: true }).click();
    await expect(page).toHaveURL(/\/maintenance\?repair=/);
    const repairId = new URL(page.url()).searchParams.get("repair")!;
    expect(await status(room.id)).toBe("Available");
    const reserved = await book("10:00","11:00");
    expect(reserved.status(), await reserved.text()).toBe(201);
    const laptopReport = await write(page.request, "repairs", { assetId: laptop, description: "The laptop battery will not charge.", priority: "high" });
    expect(laptopReport.status(), await laptopReport.text()).toBe(201);
    const laptopRepair = (await laptopReport.json()).id;
    const rejected = await write(page.request, "repairs", { assetId: laptop, description: "Duplicate battery complaint to reject.", priority: "low" });
    const duplicate = (await rejected.json()).id;

    await switchActor(page, "Anika Rao");
    const reject = await transition(duplicate, { action: "reject", expectedVersion: 1, reason: "Duplicate of the active report." });
    expect(reject.status(), await reject.text()).toBe(200);
    expect(await status(laptop)).toBe("Allocated");
    const preview = async () => {
      const response = await page.request.get(`/api/v1/repairs/${repairId}/impact`);
      expect(response.status(), await response.text()).toBe(200);
      return (await response.json()).affected.map(({ id, version }: { id: string; version: number }) => ({ id, version }));
    };
    const affected = await preview();
    expect(affected).toHaveLength(2);
    expect((await transition(repairId, { action: "approve", expectedVersion: 1, confirmed: false, affected })).status()).toBe(409);
    const race = await Promise.all([
      transition(repairId, { action: "approve", expectedVersion: 1, confirmed: true, affected }),
      book("11:00","12:00"),
    ]);
    expect(race.map((response) => response.status()).sort()).toContain(409);
    if (race[0].status() === 409) {
      expect((await race[0].json()).error.code).toBe("REPAIR_IMPACT_CHANGED");
      expect(race[1].status()).toBe(201);
      const retry = await transition(repairId, { action: "approve", expectedVersion: 1, confirmed: true, affected: await preview() });
      expect(retry.status(), await retry.text()).toBe(200);
    } else {
      expect(race[0].status()).toBe(200);
      expect((await race[1].json()).error.code).toBe("ACTIVE_REPAIR");
    }
    expect(await status(room.id)).toBe("Under Maintenance");
    const { rows: pendingBookings } = await owner.query("SELECT id FROM bookings WHERE asset_id = $1 AND cancelled_at IS NULL AND ends_at > now()", [room.id]);
    expect(pendingBookings).toHaveLength(0);
    expect((await book("10:00","11:00")).status()).toBe(409);
    const approveLaptop = await transition(laptopRepair, { action: "approve", expectedVersion: 1, confirmed: false, affected: [] });
    expect(approveLaptop.status(), await approveLaptop.text()).toBe(200);
    expect(await status(laptop)).toBe("Under Maintenance");

    for (const id of [repairId, laptopRepair]) {
      const assigned = await transition(id, { action: "assign", expectedVersion: 2, technicianId: raj.id });
      expect(assigned.status(), await assigned.text()).toBe(200);
      expect((await transition(id, { action: "start", expectedVersion: 3 })).status()).toBe(403);
    }
    await switchActor(page, "Raj Mehta");
    await page.goto(`/maintenance?repair=${repairId}&view=list`);
    await expect(page.getByRole("heading", { name: "Technician assigned", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Start repair", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start repair", exact: true }).click();
    await expect(page.getByRole("button", { name: "Resolve repair", exact: true })).toBeVisible();
    const startLaptop = await transition(laptopRepair, { action: "start", expectedVersion: 3 });
    expect(startLaptop.status(), await startLaptop.text()).toBe(200);
    for (const id of [repairId, laptopRepair]) {
      const resolved = await transition(id, { action: "resolve", expectedVersion: 4, condition: "good", resolution: "Replaced the faulty connection and verified operation." });
      expect(resolved.status(), await resolved.text()).toBe(200);
    }
    expect(await status(room.id)).toBe("Available");
    expect(await status(laptop)).toBe("Allocated");
    expect((await owner.query("SELECT snapshot_holder FROM assignments WHERE asset_id = $1 AND ended_at IS NULL", [laptop])).rows)
      .toEqual([{ snapshot_holder: "Priya Shah" }]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Resolved", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    await owner.query(`
      INSERT INTO repairs (workspace_id,asset_id,reporter_id,reporter_label,description,priority,state,
        approver_id,technician_id,technician_label,opened_at,approved_at,resolved_at)
      SELECT workspace_id,asset_id,reporter_id,reporter_label,
        CASE WHEN age = 0 THEN 'Follow-up inspection today' ELSE 'Archived inspection' END,
        'normal','resolved',approver_id,technician_id,technician_label,
        now()-make_interval(days => age),now()-make_interval(days => age),now()-make_interval(days => age)
      FROM repairs CROSS JOIN (VALUES (0), (2)) AS offsets(age) WHERE id = $1
    `, [repairId]);
    await page.goto("/dashboard");
    const dailyMetric = page.getByRole("link", { name: /Maintenance today/ });
    await expect(dailyMetric.locator("strong")).toHaveText("2");
    await dailyMetric.click();
    await expect(page.getByRole("heading", { name: "Maintenance today", exact: true })).toBeVisible();
    const groups = page.getByRole("list", { name: "Assets in maintenance today" }).getByRole("listitem");
    await expect(groups).toHaveCount(2);
    await expect(groups.filter({ hasText: "Follow-up inspection today" }).getByRole("article")).toHaveCount(2);
    await expect(page.getByText("Archived inspection", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "Board", exact: true }).click();
    await expect(page).toHaveURL(/today=1&view=board/);
    await page.getByRole("link", { name: "List", exact: true }).click();
    await expect(groups).toHaveCount(2);
  } finally {
    await owner.end();
  }
});
