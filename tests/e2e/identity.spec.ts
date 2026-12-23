import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import pg from "pg";
import { startMailSink } from "./mail-sink";

const origin = "http://localhost:3100";

function post(request: APIRequestContext, path: string, data: Record<string, unknown>) {
  return request.post(`/api/v1/${path}`, { data, headers: { origin } });
}

test("workspace redirects anonymous visitors and keeps keyboard access to sign-in", async ({ page }) => {
  await page.goto("/workspace");
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByRole("link", { name: "Skip to content" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.getByLabel("Color theme").selectOption("dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect((await page.request.get("/api/v1/assets")).status()).toBe(401);
});

test("email verification gates employee access and reset tokens revoke sessions", async ({ browser, request }) => {
  const email = `employee+${randomUUID()}@example.test`;
  const password = "AssetFlow Test Password 41";
  const newPassword = "AssetFlow New Password 42";
  const context = await browser.newContext({ baseURL: origin });
  const mail = await startMailSink();
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    const injected = await post(request, "auth/sign-up/email", { name: "Employee Test", email, password, role: "admin" });
    expect(injected.status()).toBe(422);
    const outside = await post(request, "auth/sign-up/email", { name: "Outside Test", email: "outside@invalid.test", password });
    expect(outside.status()).toBe(403);
    expect((await post(request, "auth/sign-up/email", { name: "Employee Test", email, password })).status()).toBe(200);
    expect((await post(context.request, "auth/sign-in/email", { email, password })).status()).toBe(403);

    await expect.poll(() => mail.link(email, "Verify your AssetFlow email")).toContain("/verify-email");
    const verification = mail.link(email, "Verify your AssetFlow email");
    expect(verification).toContain("/verify-email");
    const page = await context.newPage();
    const invalid = new URL(verification);
    invalid.searchParams.set("token", "invalid");
    await page.goto(invalid.href);
    await expect(page.getByText(/invalid or expired/)).toBeVisible();
    await expect(page.getByText("Email verified. You can sign in.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Resend verification email" })).toBeVisible();
    await page.goto(verification);
    await expect(page.getByRole("status")).toHaveText("Email verified. You can sign in.");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
    await expect(page.getByText("Employee", { exact: true }).first()).toBeVisible();

    const known = await post(request, "auth/request-password-reset", { email });
    const unknown = await post(request, "auth/request-password-reset", { email: "unknown@example.test" });
    expect(await known.json()).toEqual(await unknown.json());
    await expect.poll(() => mail.link(email, "Reset your AssetFlow password")).toContain("/reset-password");
    const recovery = mail.link(email, "Reset your AssetFlow password");
    const anonymous = await browser.newContext({ baseURL: origin });
    try {
      const recoveryPage = await anonymous.newPage();
      await recoveryPage.goto(recovery);
      const token = new URL(recoveryPage.url()).searchParams.get("token");
      expect(token).toBeTruthy();
      await recoveryPage.getByLabel("New password").fill(newPassword);
      await recoveryPage.getByRole("button", { name: "Save password" }).click();
      await expect(recoveryPage.getByRole("status")).toContainText("Your password is saved");
      expect((await post(anonymous.request, "auth/reset-password", { token, newPassword })).ok()).toBe(false);
      await page.reload();
      await expect(page).toHaveURL(/\/login\?next=/);
      expect((await post(context.request, "auth/sign-in/email", { email, password })).status()).toBe(401);
      expect((await post(context.request, "auth/sign-in/email", { email, password: newPassword })).ok()).toBe(true);
      await owner.query("UPDATE memberships SET active = false WHERE user_id = (SELECT id FROM auth_users WHERE email = $1)", [email]);
      await page.goto("/workspace");
      await expect(page).toHaveURL(/\/login\?next=/);
      expect((await post(anonymous.request, "auth/sign-in/email", { email, password: newPassword })).status()).toBe(403);
    } finally { await anonymous.close(); }
  } finally {
    await owner.query("DELETE FROM memberships WHERE user_id = (SELECT id FROM auth_users WHERE email = $1)", [email]);
    await owner.query("DELETE FROM auth_users WHERE email = $1", [email]);
    await owner.end();
    await mail.close();
    await context.close();
  }
});
