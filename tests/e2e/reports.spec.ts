import { prepareWorkspace, signIn } from "../fixtures/workspace";
import { expect,test } from "@playwright/test";
import pg from "pg";

test("reports, exports and activity use the authorized workspace facts", async ({page}) => {
  test.setTimeout(45_000);
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    const { workspaceId: workspace } = await prepareWorkspace();
    await signIn(page.request);
    await page.goto("/workspace");
    expect((await page.request.get("/api/v1/reports/utilization")).status()).toBe(403);
    expect((await page.request.get("/api/v1/reports/utilization/export")).status()).toBe(403);
    await signIn(page.request, "Mira Das");
    await page.goto("/workspace");
    await expect(page.getByRole("button",{name:"Account menu for Mira Das"})).toBeVisible();
    const facilities = (await owner.query("SELECT id FROM departments WHERE workspace_id = $1 AND name = 'Facilities'",[workspace])).rows[0].id;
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
    const exportHref = (await page.getByRole("link",{name:"Export CSV"}).getAttribute("href"))!;
    const csv = await page.request.get(exportHref);
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain('"AF-0114","Field laptop"');
    await page.getByRole("link",{name:"Booking heatmap",exact:true}).click();
    await expect(page.getByRole("heading",{name:"When are shared resources busiest?"})).toBeVisible();
    const grid = page.getByRole("table",{name:/Booked minutes by weekday/});
    await expect(grid).toBeVisible();
    await grid.getByRole("button").first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(grid.getByRole("button").nth(1)).toBeFocused();
    await page.goto("/activity?area=asset");
    await expect(page.getByRole("heading",{name:"AF-0114 · Field laptop",exact:true})).toBeVisible();
    const log = await page.request.get("/api/v1/activity?area=asset");
    expect(log.status()).toBe(200);
    expect((await log.json()).rows.every((row:{action:string})=>row.action.startsWith("asset."))).toBeTruthy();
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  } finally {
    await owner.end();
  }
});
