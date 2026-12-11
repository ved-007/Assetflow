import { expect, test } from "@playwright/test";

test("app is live and can query PostgreSQL", async ({ request }) => {
  const live = await request.get("/api/health");
  expect(live.ok()).toBeTruthy();
  expect(await live.json()).toEqual({ status: "ok" });
  const ready = await request.get("/api/ready");
  expect(ready.ok()).toBeTruthy();
  expect(await ready.json()).toEqual({ status: "ready" });
});
