import { prepareWorkspace, signIn } from "../fixtures/workspace";
import AxeBuilder from "@axe-core/playwright";
import { expect,test } from "@playwright/test";

test("login serves a fresh script nonce and rejects cross-origin authentication mutation", async ({page,request}) => {
  const first = await page.goto("/login");
  const policy = first?.headers()["content-security-policy"];
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("'strict-dynamic'");
  expect(first?.headers()["x-content-type-options"]).toBe("nosniff");
  const nonce = await page.locator("head script[nonce]").first().evaluate((element) => (element as HTMLScriptElement).nonce);
  expect(policy).toContain(`'nonce-${nonce}'`);
  const second = await page.reload();
  expect(second?.headers()["content-security-policy"]).not.toContain(`'nonce-${nonce}'`);
  const denied = await request.post("/api/v1/auth/sign-out",{ data:{},headers:{ Origin:"https://example.invalid" } });
  expect(denied.status()).toBe(403);
  expect(denied.headers()["x-request-id"]).toBeTruthy();
});

test("workspace screens pass automated accessibility checks in both themes", async ({browser}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ baseURL:"http://localhost:3100",bypassCSP:true,
    viewport:{width:390,height:844},reducedMotion:"reduce" });
  try {
    const page = await context.newPage();
    const inspect = async (path: string, heading: string) => {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      if (path === "/reports") await expect(page.locator(".recharts-surface").first()).toBeVisible();
      if (path === "/reports?metric=heatmap") await page.getByText("Data table", { exact: true }).click();
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        if (width === 390 && path.startsWith("/audits/")) {
          const checklist = page.getByRole("region", { name: "Checklist" });
          await checklist.focus();
          await expect(checklist).toBeFocused();
          await page.keyboard.press("ArrowRight");
          await expect.poll(() => checklist.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
        }
        for (const theme of ["light","dark"]) {
          await page.getByLabel("Color theme").selectOption(theme);
          await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
          const check = `${path} · ${width}px · ${theme}`;
          const scan = await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
          expect.soft(scan.violations.map(({id,nodes}) => ({id,targets:nodes.map((node)=>node.target)})), check).toEqual([]);
          expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth), check).toBe(width);
        }
      }
    };
    await inspect("/signup", "Create an account");
    await inspect("/forgot-password", "Reset your password");
    await inspect("/reset-password?token=test-token", "Set a new password");
    await inspect("/login", "Sign in");
    const { laptop: asset } = await prepareWorkspace();
    await signIn(page.request);
    await inspect("/workspace", "Workspace");
    const search = page.getByRole("button", { name: "Search assets Ctrl K", exact: true });
    await search.focus();
    await page.keyboard.press("Control+k");
    const searchDialog = page.getByRole("dialog", { name: "Search assets" });
    await expect(searchDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(searchDialog).toBeHidden();
    await expect(search).toBeFocused();
    await inspect("/dashboard", "Dashboard");
    await inspect("/assets", "Assets");
    await inspect(`/assets/${asset}`, "Field laptop");
    await inspect(`/custody?item=${asset}`, "Custody");
    await inspect("/bookings", "Bookings");
    await inspect("/inbox", "Inbox");
    await signIn(page.request, "Samira Sen");
    await page.goto("/workspace");
    await expect(page.getByRole("button", { name: "Account menu for Samira Sen" })).toBeVisible();
    await inspect("/organization", "Organization");
    await inspect("/audits", "Audits");
    const audit = await page.getByRole("link", { name: "Studio equipment check", exact: true }).getAttribute("href");
    await inspect(audit!, "Studio equipment check");
    await inspect("/reports", "Reports");
    await inspect("/reports?metric=heatmap", "Reports");
    await signIn(page.request, "Anika Rao");
    await page.goto("/workspace");
    await expect(page.getByRole("button", { name: "Account menu for Anika Rao" })).toBeVisible();
    await inspect("/maintenance", "Maintenance");
    await inspect("/activity", "Activity");
  } finally {
    await context.close();
  }
});
