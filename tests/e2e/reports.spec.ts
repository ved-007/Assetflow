import { randomUUID } from "node:crypto";
import { prepareWorkspace, signIn } from "../fixtures/workspace";
import { addLocalDays, localDate } from "../../src/server/clock";
import { expect,test } from "@playwright/test";
import pg from "pg";

const origin = "http://localhost:3100";

test("reports, exports and activity use the authorized workspace facts", async ({page}) => {
  test.setTimeout(45_000);
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    const { workspaceId: workspace, laptop } = await prepareWorkspace();
    await signIn(page.request);
    await page.goto("/workspace");
    expect((await page.request.get("/api/v1/reports/utilization")).status()).toBe(403);
    expect((await page.request.get("/api/v1/reports/utilization/export")).status()).toBe(403);
    await signIn(page.request, "Mira Das");
    await page.goto("/workspace");
    await expect(page.getByRole("button",{name:"Account menu for Mira Das"})).toBeVisible();
    const facilities = (await owner.query("SELECT id FROM departments WHERE workspace_id = $1 AND name = 'Facilities'",[workspace])).rows[0].id;
    const computing = (await owner.query("SELECT id FROM categories WHERE workspace_id = $1 AND name = 'Computing'",[workspace])).rows[0].id;
    expect((await page.request.get(`/api/v1/reports/utilization?department=${facilities}`)).status()).toBe(403);
    const own = await page.request.get("/api/v1/reports/utilization");
    expect(own.status(),await own.text()).toBe(200);
    expect(await own.text()).toContain("AF-0114");
    expect(await own.text()).not.toContain("AF-0130");
    await signIn(page.request, "Anika Rao");
    await page.goto("/workspace");
    await expect(page.getByRole("button",{name:"Account menu for Anika Rao"})).toBeVisible();
    await page.goto("/reports");
    await expect(page.getByRole("heading",{name:"How much eligible time is occupied?"})).toBeVisible();
    await expect(page.getByRole("row").filter({hasText:"AF-0114"})).toBeVisible();
    const exportHref = (await page.getByRole("link",{name:"Export CSV",exact:true}).getAttribute("href"))!;
    const csv = await page.request.get(exportHref);
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain('"AF-0114","Field laptop"');

    // C1: Utilization trend buckets and CSV export
    const trendHref = (await page.getByRole("link",{name:"Export trend CSV",exact:true}).getAttribute("href"))!;
    const trendCsv = await page.request.get(trendHref);
    expect(trendCsv.status()).toBe(200);
    const trendText = await trendCsv.text();
    expect(trendText).toContain('"Period","Start","End","Granularity"');
    expect(trendText).toContain('"Custody proxy utilization (%)"');
    const utilJson = await (await page.request.get("/api/v1/reports/utilization")).json();
    expect(utilJson.trend).toHaveLength(30);

    // C2: Deadlines unit counts schedules and notes distinct assets
    const deadlinesJson = await (await page.request.get("/api/v1/reports/deadlines")).json();
    expect(deadlinesJson.rows).toHaveLength(6);
    expect(deadlinesJson.chart.find((item: { name: string }) => item.name === "Missing date")?.value).toBe(6);
    expect(deadlinesJson.note).toContain("3 distinct assets across 6 schedules");
    await page.goto("/reports?metric=deadlines");
    await expect(page.locator(".report-legend")).toContainText("schedules");

    // C3: Historical deadlines stay stable after later schedule edit and retirement
    const today = localDate(new Date(), "Asia/Kolkata");
    const yesterday = addLocalDays(today, -1);
    const initialServiceDue = addLocalDays(today, 5);
    const createdRes = await page.request.post("/api/v1/assets", {
      headers: { origin, "Idempotency-Key": randomUUID() },
      data: {
        name: "Backup meter", categoryId: computing, departmentId: facilities, location: "Lab A",
        condition: "good", acquiredOn: addLocalDays(today, -60), bookable: false,
        serviceDueOn: initialServiceDue, retireOn: null, fields: {},
      },
    });
    expect(createdRes.status(), await createdRes.text()).toBe(201);
    const created = await createdRes.json();
    const historyQuery = `to=${yesterday}&resource=${created.id}`;
    const beforeReport = await (await page.request.get(`/api/v1/reports/deadlines?${historyQuery}`)).json();
    const beforeCsv = await (await page.request.get(`/api/v1/reports/deadlines/export?${historyQuery}`)).text();
    expect(beforeReport.rows).toHaveLength(2);
    expect(beforeCsv).toContain(initialServiceDue);

    const patchedRes = await page.request.patch(`/api/v1/assets/${created.id}`, {
      headers: { origin, "Idempotency-Key": randomUUID() },
      data: {
        name: "Backup meter", categoryId: computing, departmentId: facilities, location: "Lab A",
        condition: "good", acquiredOn: addLocalDays(today, -60), bookable: false,
        serviceDueOn: addLocalDays(today, 45), retireOn: addLocalDays(today, 180), fields: {},
        expectedVersion: created.version,
      },
    });
    expect(patchedRes.status(), await patchedRes.text()).toBe(200);
    const patched = await patchedRes.json();
    const retiredRes = await page.request.post(`/api/v1/assets/${created.id}/transitions`, {
      headers: { origin, "Idempotency-Key": randomUUID() },
      data: { action: "retire", reason: "Replaced by newer unit", expectedVersion: patched.version },
    });
    expect(retiredRes.status(), await retiredRes.text()).toBe(200);

    const afterReport = await (await page.request.get(`/api/v1/reports/deadlines?${historyQuery}`)).json();
    const afterCsv = await (await page.request.get(`/api/v1/reports/deadlines/export?${historyQuery}`)).text();
    expect(afterReport.rows).toEqual(beforeReport.rows);
    expect(afterCsv).toBe(beforeCsv);

    await page.goto("/reports");
    await page.getByRole("link",{name:"Booking heatmap",exact:true}).click();
    await expect(page.getByRole("heading",{name:"When are shared resources busiest?"})).toBeVisible();
    const grid = page.getByRole("table",{name:/Booked minutes by weekday/});
    await expect(grid).toBeVisible();
    await grid.getByRole("button").first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(grid.getByRole("button").nth(1)).toBeFocused();
    await page.goto("/activity?area=asset");
    const laptopHeading = page.getByRole("heading",{name:"AF-0114 · Field laptop",exact:true});
    await expect(laptopHeading).toBeVisible();
    await expect(laptopHeading.getByRole("link")).toHaveAttribute("href",`/assets/${laptop}`);
    const log = await page.request.get("/api/v1/activity?area=asset");
    expect(log.status()).toBe(200);
    expect((await log.json()).rows.every((row:{action:string})=>row.action.startsWith("asset."))).toBeTruthy();
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  } finally {
    await owner.end();
  }
});
