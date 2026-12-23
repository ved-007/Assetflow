import { prepareWorkspace, signIn } from "../fixtures/workspace";
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

const origin = "http://localhost:3100";

function command(request: APIRequestContext, route: string, data: object, method = "POST", key = randomUUID()) {
  return request.fetch(`/api/v1/${route}`, { method, data, headers: { origin, "Idempotency-Key": key } });
}

test("Admin manages the directory and a department cycle is rejected", async ({ page }) => {
  await prepareWorkspace();
  await signIn(page.request, "Samira Sen");
  await page.goto("/organization");
  await expect(page.getByRole("heading", { name: "Organization", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add department", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Test workshop");
  await page.getByRole("dialog").getByRole("button", { name: "Add department", exact: true }).click();
  await expect(page.getByRole("rowheader", { name: "Test workshop" })).toBeVisible();

  const aResponse = await command(page.request, "departments", { name: "Cycle parent" });
  expect(aResponse.status(), await aResponse.text()).toBe(201);
  const a = await aResponse.json();
  const bResponse = await command(page.request, "departments", { name: "Cycle child", parentId: a.id });
  expect(bResponse.status(), await bResponse.text()).toBe(201);
  const b = await bResponse.json();
  const cycle = await command(page.request, `departments/${a.id}`, { name: "Cycle parent", parentId: b.id, expectedVersion: a.version }, "PATCH");
  expect(cycle.status(), await cycle.text()).toBe(409);

  const categories = await command(page.request, "categories", { name: "Test instruments", definitions: [
    { key: "channel_count", label: "Channel count", type: "number", required: true },
  ] });
  expect(categories.status(), await categories.text()).toBe(201);
  await page.getByRole("link", { name: "Categories", exact: true }).click();
  await expect(page.getByRole("rowheader", { name: "Test instruments" })).toBeVisible();
  await expect(page.getByText("Channel count", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Workshop tools");
  await page.getByRole("dialog").getByRole("button", { name: "Add category", exact: true }).click();
  await expect(page.getByRole("rowheader", { name: "Workshop tools" })).toBeVisible();

  await page.getByRole("link", { name: "Employees", exact: true }).click();
  await page.getByRole("button", { name: "Edit Raj Mehta", exact: true }).click();
  await page.getByRole("combobox", { name: "Role", exact: true }).selectOption("manager");
  await expect(page.getByText("Manage assets, approve custody and repairs, and view operational reports.")).toBeVisible();
  await page.getByLabel("Confirm new permissions").check();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "Raj Mehta" })).toContainText("Asset Manager");
  await signIn(page.request, "Anika Rao");
  await page.goto("/assets");
  await page.getByRole("button", { name: "Register asset", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Register asset" });
  await editor.getByLabel("Home department").selectOption({ label: "Test workshop" });
  await editor.getByRole("combobox", { name: "Category", exact: true }).selectOption({ label: "Workshop tools" });
});

test("asset tags stay unique under parallel registration and mobile lookup opens the correct record", async ({ page, browser }) => {
  const other = await browser.newContext({ baseURL: origin });
  try {
    await prepareWorkspace();
    await signIn(page.request, "Anika Rao");
    expect((await page.request.get("/api/v1/departments")).status()).toBe(403);
    const category = await page.request.get("/api/v1/assets");
    expect(category.ok(), await category.text()).toBeTruthy();
    await page.goto("/assets");
    const heading = page.getByRole("heading", { name: "Assets", exact: true });
    await expect(heading).toBeVisible();
    await page.getByRole("button", { name: "Register asset", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Register asset" });
    const categoryId = await form.getByRole("combobox", { name: "Category", exact: true }).locator("option").filter({ hasText: "Computing" }).getAttribute("value");
    const common = { categoryId, location: "Studio North", condition: "good", acquiredOn: "2026-01-01", bookable: false, costMinor: 120000 };
    const firstKey = randomUUID();
    const [one, two] = await Promise.all([
      command(page.request, "assets", { ...common, name: "Parallel laptop A", serial: "PAR-A" }, "POST", firstKey),
      command(page.request, "assets", { ...common, name: "Parallel laptop B", serial: "PAR-B" }),
    ]);
    expect(one.status(), await one.text()).toBe(201);
    expect(two.status(), await two.text()).toBe(201);
    const [a, b] = await Promise.all([one.json(), two.json()]);
    expect(a.tag).not.toBe(b.tag);
    const repeat = await command(page.request, "assets", { ...common, name: "Parallel laptop A", serial: "PAR-A" }, "POST", firstKey);
    expect(repeat.status()).toBe(201);
    expect(await repeat.json()).toEqual(a);
    const mismatch = await command(page.request, "assets", { ...common, name: "Parallel laptop C", serial: "PAR-C" }, "POST", firstKey);
    expect(mismatch.status()).toBe(409);

    await form.getByLabel("Asset name").fill("Studio monitor");
    await form.getByRole("combobox", { name: "Category", exact: true }).selectOption(categoryId!);
    await form.getByLabel("Serial number").fill("MON-100");
    await form.getByLabel("Location", { exact: true }).fill("Media lab");
    await form.getByLabel("Acquisition date").fill("2026-01-01");
    await form.getByRole("button", { name: "Register asset", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Studio monitor", exact: true })).toBeVisible();
    expect((await other.request.get(`/api/v1/assets/${a.id}`)).status()).toBe(401);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Open navigation" }).click();
    const navigation = page.getByRole("dialog", { name: "Navigation" });
    await navigation.getByRole("link", { name: "Assets", exact: true }).click();
    await expect(navigation).toBeHidden();
    await expect(page.getByRole("heading", { name: "Assets", exact: true })).toBeVisible();
    await expect(page.locator(".inventory-table").first()).toBeAttached();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.getByRole("button", { name: "Scan label", exact: true }).click();
    await page.getByLabel("Asset tag, serial or label link").fill("MON-100");
    await page.getByRole("button", { name: "Find asset", exact: true }).click();
    await expect(page).toHaveURL(/\/assets\?q=MON-100/);
    await expect(page.getByRole("searchbox", { name: "Search assets" })).toHaveValue("MON-100");
    await expect(page.getByRole("link", { name: /Open .* Studio monitor/ })).toBeVisible();
    await page.getByRole("link", { name: /Open .* Studio monitor/ }).click();
    await expect(page.getByRole("heading", { name: "Studio monitor", exact: true })).toBeVisible();
    await expect(page).toHaveURL(/q=MON-100/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally { await other.close(); }
});
