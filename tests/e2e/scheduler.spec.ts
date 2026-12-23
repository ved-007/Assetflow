import { expect, test } from "@playwright/test";

test("scheduled jobs require a credential and report delivery stats and heartbeat health", async ({ request }) => {
  expect((await request.post("/api/v1/jobs")).status()).toBe(403);
  expect((await request.get("/api/v1/jobs")).status()).toBe(403);
  const headers = { authorization: `Bearer ${process.env.JOB_SECRET}` };
  const run = await request.post("/api/v1/jobs", { headers });
  expect(run.ok(), await run.text()).toBe(true);
  const stats = await run.json();
  expect(stats).toMatchObject({
    claimed: expect.any(Number),
    delivered: expect.any(Number),
    skipped: expect.any(Number),
    failed: 0,
    exhausted: 0,
    maxLagMs: expect.any(Number),
  });
  const health = await request.get("/api/v1/jobs", { headers });
  expect(health.ok(), await health.text()).toBe(true);
  expect(await health.json()).toMatchObject({
    status: "ok",
    stale: false,
    checkedAt: expect.any(String),
    delivered: stats.delivered,
    skipped: stats.skipped,
    failed: 0,
    exhausted: 0,
  });
});
