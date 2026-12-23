import { prepareWorkspace, signIn } from "../fixtures/workspace";
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import pg from "pg";

const origin = "http://localhost:3100";
function command(request: APIRequestContext, endpoint: string, data: object, method = "POST") {
  return request.fetch(`/api/v1/${endpoint}`, { method, data, headers: { origin, "Idempotency-Key": randomUUID() } });
}

test("Room B2 rejects overlap, suggests the adjacent slot, preserves a failed move, and cancels reminders", async ({ page }) => {
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  try {
    const { workspaceId: workspace, bookingDay } = await prepareWorkspace();
    await signIn(page.request);
    await page.goto(`/bookings?date=${bookingDay}`);
    await expect(page.getByRole("heading", { name: "Book Room B2", exact: true })).toBeVisible();
    const confirmation = page.getByRole("status");
    await expect(confirmation).toBeAttached();
    await expect(confirmation).toBeEmpty();
    await expect(page.getByText(/09:00–10:00 · Reserved/).last()).toBeVisible();
    await page.getByLabel("Start time", { exact: true }).fill("09:30");
    await page.getByLabel("End time", { exact: true }).fill("10:30");
    await page.getByRole("button", { name: "Book resource", exact: true }).click();
    const error = page.getByRole("alert").filter({ hasText: "That slot overlaps an existing booking." });
    await expect(error).toBeVisible();
    await expect(error).toContainText("10:00–11:00");
    await page.getByRole("button", { name: "Use next free slot", exact: true }).click();
    await expect(page.getByLabel("Start time", { exact: true })).toHaveValue("10:00");
    await page.getByRole("button", { name: "Book resource", exact: true }).click();
    await expect(confirmation).toHaveText("Room B2 is booked.");
    const { rows: [saved] } = await owner.query<{ id: string; asset_id: string; day: string; starts_at: Date }>(`
      SELECT b.id,b.asset_id,(b.starts_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day,b.starts_at
      FROM bookings b JOIN memberships m ON m.id = b.organizer_id
      WHERE b.workspace_id = $1 AND m.display_name = 'Raj Mehta' AND b.starts_at > now()
    `, [workspace]);
    const inbox = await page.request.get("/api/v1/notifications?filter=booking");
    expect((await inbox.json()).rows).toEqual(expect.arrayContaining([expect.objectContaining({
      href: `/bookings?asset=${saved.asset_id}&date=${bookingDay}#booking-${saved.id}`,
    })]));
    await expect(page.locator(".calendar-block")).toHaveCount(2);
    const blocks = await page.locator(".calendar-block").evaluateAll(nodes =>
      nodes.map(node => node.getBoundingClientRect().toJSON()));
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks[1].top).toBeGreaterThanOrEqual(blocks[0].bottom);
    const slot = (start: string, end: string) => ({ startsAt: `${saved.day}T${start}:00+05:30`, endsAt: `${saved.day}T${end}:00+05:30` });
    const denied = await command(page.request, `bookings/${saved.id}`, { ...slot("09:00","09:45"), expectedVersion: 1 }, "PATCH");
    expect(denied.status(), await denied.text()).toBe(409);
    expect((await denied.json()).error.code).toBe("BOOKING_OVERLAP");
    expect((await owner.query("SELECT starts_at FROM bookings WHERE id = $1", [saved.id])).rows[0].starts_at).toEqual(saved.starts_at);

    const parallel = await Promise.all([
      command(page.request, "bookings", { assetId: saved.asset_id, ...slot("11:00","12:00") }),
      command(page.request, "bookings", { assetId: saved.asset_id, ...slot("11:15","11:45") }),
    ]);
    expect(parallel.map((response) => response.status()).sort()).toEqual([201, 409]);

    const moved = await command(page.request, `bookings/${saved.id}`, { ...slot("12:00","13:00"), expectedVersion: 1 }, "PATCH");
    expect(moved.status(), await moved.text()).toBe(200);
    const cancelled = await command(page.request, `bookings/${saved.id}/cancel`, { expectedVersion: 2, reason: "Meeting moved to another day" });
    expect(cancelled.status(), await cancelled.text()).toBe(200);
    const { rows: reminders } = await owner.query("SELECT occurrence,completed_at FROM outbox WHERE entity_id = $1 ORDER BY occurrence", [saved.id]);
    expect(reminders).toHaveLength(2);
    expect(reminders.every(({ completed_at }) => completed_at !== null)).toBeTruthy();
    await owner.query("UPDATE outbox SET due_at = now(), completed_at = NULL WHERE entity_id = $1 AND occurrence = '2'", [saved.id]);
    const job = await page.request.post("/api/v1/jobs", { headers: { Authorization: `Bearer ${process.env.JOB_SECRET}` } });
    expect(job.status(), await job.text()).toBe(200);
    expect((await owner.query("SELECT id FROM events WHERE entity_id = $1 AND action = 'booking.reminder'", [saved.id])).rows).toHaveLength(0);
    const replacement = await command(page.request, "bookings", { assetId: saved.asset_id, ...slot("12:00","13:00") });
    expect(replacement.status(), await replacement.text()).toBe(201);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByRole("navigation", { name: "Calendar view" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Slot list", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    await owner.end();
  }
});
