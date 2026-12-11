import { expect, test } from "@playwright/test";

test("scheduled jobs require a credential and report delivery stats", async ({ request }) => {
  expect((await request.post("/api/v1/jobs")).status()).toBe(403);
  const run = await request.post("/api/v1/jobs", {
    headers: { authorization: `Bearer ${process.env.JOB_SECRET}` },
  });
  expect(run.ok(), await run.text()).toBe(true);
  expect(await run.json()).toMatchObject({ failed: 0, delivered: expect.any(Number) });
});
