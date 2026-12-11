import { prepareWorkspace, signIn } from "../fixtures/workspace";
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import pg from "pg";

const origin = "http://localhost:3100";

function post(request: APIRequestContext, path: string, data: object) {
  return request.post(`/api/v1/${path}`, { data, headers: { origin, "Idempotency-Key": randomUUID() } });
}

async function asActor(browser: Browser, owner: pg.Client, workspace: string, name: string) {
  const { rows: [actor] } = await owner.query<{ id: string }>(`
    SELECT id FROM memberships WHERE workspace_id = $1 AND display_name = $2
  `, [workspace, name]);
  const context = await browser.newContext({ baseURL: origin });
  await signIn(context.request, name);
  return { context, id: actor.id };
}

const payload = (expectedVersion = 1) => ({ decision: "approve", expectedVersion });
type Holder = { id: string; snapshot_holder: string; starts_at: Date; ended_at: Date | null };

test("Raj can request AF-0114 and simultaneous independent reviewers leave exactly one holder", async ({ page, browser }) => {
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  const participants: Awaited<ReturnType<typeof asActor>>[] = [];
  try {
    const { laptop: uuid } = await prepareWorkspace();
    await signIn(page.request);
    const initial = (await owner.query<{ workspace_id: string; id: string }>(`
      SELECT workspace_id,id FROM assignments WHERE asset_id = $1 AND ended_at IS NULL
    `, [uuid])).rows[0];
    const workspace = initial.workspace_id;
    const [mira, anika, dev, samira] = await Promise.all(
      ["Mira Das","Anika Rao","Dev Iyer","Samira Sen"].map((name) => asActor(browser, owner, workspace, name)),
    );
    participants.push(mira, anika, dev, samira);
    await page.goto(`/custody?item=${uuid}`);
    await expect(page.getByText("Currently held by Priya Shah · Engineering", { exact: true })).toBeVisible();
    const confirmation = page.getByRole("status");
    await expect(confirmation).toBeAttached();
    await expect(confirmation).toBeEmpty();
    await page.getByLabel("Reason", { exact: true }).fill("Joining the field inventory team");
    await page.getByRole("button", { name: "Request transfer", exact: true }).click();
    await expect(confirmation).toContainText("Request sent for review");
    expect((await owner.query("SELECT snapshot_holder FROM assignments WHERE asset_id = $1 AND ended_at IS NULL", [uuid])).rows)
      .toEqual([{ snapshot_holder: "Priya Shah" }]);
    const { rows: [rajRequest] } = await owner.query<{ id: string }>(`SELECT id FROM custody_requests WHERE asset_id = $1`, [uuid]);
    const directAdmin = await post(samira.context.request, `custody-requests/${rajRequest.id}/decision`, payload());
    expect(directAdmin.status()).toBe(403);
    const selfApproval = await post(page.request, `custody-requests/${rajRequest.id}/decision`, payload());
    expect(selfApproval.status()).toBe(403);

    const rejected = await post(anika.context.request, `custody-requests/${rajRequest.id}/decision`, {
      decision: "reject", reason: "The laptop is still in the field today.", expectedVersion: 1,
    });
    expect(rejected.status(), await rejected.text()).toBe(200);
    expect((await owner.query("SELECT snapshot_holder FROM assignments WHERE asset_id = $1 AND ended_at IS NULL", [uuid])).rows)
      .toEqual([{ snapshot_holder: "Priya Shah" }]);

    const base = { type: "transfer", assetId: uuid, sourceAssignmentId: initial.id, expectedVersion: 1 };
    const newRaj = await post(page.request, "custody-requests", { ...base, targetMemberId: (await owner.query(
      "SELECT id FROM memberships WHERE workspace_id = $1 AND display_name = 'Raj Mehta'", [workspace])).rows[0].id, reason: "Field team handoff approved" });
    const alternative = await post(mira.context.request, "custody-requests", { ...base, targetMemberId: mira.id, reason: "Alternate field team request" });
    expect(newRaj.status(), await newRaj.text()).toBe(201);
    expect(alternative.status(), await alternative.text()).toBe(201);
    const reviewer = await anika.context.newPage();
    await reviewer.goto("/dashboard");
    const decisions = reviewer.getByRole("link", { name: /Decisions for you/ });
    await expect(decisions.locator("strong")).toHaveText("2");
    await decisions.click();
    await expect(reviewer.getByRole("heading", { name: "Decisions for you" })).toBeVisible();
    await expect(reviewer.getByRole("button", { name: "Review request" })).toHaveCount(2);
    await expect(reviewer.getByText("The laptop is still in the field today.")).toHaveCount(0);
    await page.goto("/dashboard");
    await page.getByRole("link", { name: /0\s*Decisions for you/ }).click();
    await expect(page.getByRole("heading", { name: "No decisions awaiting you" })).toBeVisible();

    const ids = [(await newRaj.json()).id, (await alternative.json()).id];
    const results = await Promise.all([
      post(anika.context.request, `custody-requests/${ids[0]}/decision`, payload()),
      post(dev.context.request, `custody-requests/${ids[1]}/decision`, payload()),
    ]);
    expect(results.map((response) => response.status()).sort()).toEqual([200, 409]);
    const loser = results.find((response) => response.status() === 409)!;
    expect((await loser.json()).error.code).toBe("STALE_ASSIGNMENT");
    const { rows: holds } = await owner.query<Holder>(`
      SELECT id,snapshot_holder,starts_at,ended_at FROM assignments WHERE asset_id = $1 ORDER BY starts_at
    `, [uuid]);
    expect(holds).toHaveLength(2);
    expect(holds[0].ended_at).toEqual(holds[1].starts_at);
    expect(holds[1].ended_at).toBeNull();
    expect(["Raj Mehta","Mira Das"]).toContain(holds[1].snapshot_holder);
    const { rows: events } = await owner.query("SELECT changes FROM events WHERE entity_id = $1 AND action = 'custody.transfer_approved'", [uuid]);
    expect(events).toHaveLength(1);
    expect(events[0].changes).toMatchObject({ before: "Priya Shah", after: holds[1].snapshot_holder });

    await page.goto("/inbox");
    await expect(page.getByRole("link", { name: "AF-0114 transfer rejected" })).toBeVisible();
    const notification = page.getByRole("listitem").filter({ hasText: "AF-0114 transfer rejected" });
    await notification.getByRole("button", { name: "Mark read", exact: true }).click();
    await expect(notification.getByRole("button", { name: "Mark read", exact: true })).toHaveCount(0);
  } finally {
    await Promise.all(participants.map(({ context }) => context.close()));
    await owner.end();
  }
});

test("return check-in is atomic and an overdue job stops delivering after check-in", async ({ page, browser }) => {
  const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await owner.connect();
  let manager: Awaited<ReturnType<typeof asActor>> | undefined;
  try {
    const { workspaceId: workspace } = await prepareWorkspace();
    await signIn(page.request);
    manager = await asActor(browser, owner, workspace, "Anika Rao");
    const { rows: [asset] } = await owner.query<{ id: string; version: number; assignment: string }>(`
      SELECT a.id,a.version,x.id AS assignment FROM assets a JOIN assignments x ON x.asset_id = a.id
      WHERE a.workspace_id = $1 AND a.tag = 'AF-0062' AND x.ended_at IS NULL
    `, [workspace]);
    const jobs = () => page.request.post("/api/v1/jobs", { headers: { Authorization: `Bearer ${process.env.JOB_SECRET}` } });
    const scheduled = await jobs();
    expect(scheduled.status(), await scheduled.text()).toBe(200);
    const scheduler = await scheduled.json();
    expect(scheduler.claimed).toBeGreaterThan(0);
    expect(scheduler.maxLagMs).toBeGreaterThanOrEqual(0);
    expect(scheduler.exhausted).toBe(0);
    const inboxBefore = await page.request.get("/api/v1/notifications?filter=alert");
    expect((await inboxBefore.json()).rows.filter((row: { title: string }) => row.title === "AF-0062 return overdue")).toHaveLength(1);
    const request = await post(page.request, "custody-requests", { assetId: asset.id, sourceAssignmentId: asset.assignment,
      expectedVersion: asset.version, type: "return", reason: "The project is complete." });
    expect(request.status(), await request.text()).toBe(201);
    const { id } = await request.json();
    const failure = await post(manager.context.request, `custody-requests/${id}/decision`, payload());
    expect(failure.status()).toBe(422);
    const { rows: open } = await owner.query("SELECT id FROM assignments WHERE id = $1 AND ended_at IS NULL", [asset.assignment]);
    expect(open).toHaveLength(1);
    const accepted = await post(manager.context.request, `custody-requests/${id}/decision`, { ...payload(), condition: "good", notes: "Inspected the cable and lens." });
    expect(accepted.status(), await accepted.text()).toBe(200);
    const assignment = (await owner.query("SELECT ended_at,return_condition FROM assignments WHERE id = $1", [asset.assignment])).rows[0];
    expect(assignment.ended_at).toBeTruthy();
    expect(assignment.return_condition).toBe("good");
    await owner.query("UPDATE outbox SET completed_at = NULL WHERE workspace_id = $1 AND entity_id = $2", [workspace, asset.assignment]);
    expect((await jobs()).status()).toBe(200);
    const { rows: events } = await owner.query("SELECT id FROM events WHERE workspace_id = $1 AND entity_id = $2 AND action = 'custody.overdue'", [workspace, asset.id]);
    expect(events).toHaveLength(1);
    const dashboard = await page.request.get("/api/v1/dashboard");
    expect(dashboard.status(), await dashboard.text()).toBe(200);
    expect((await dashboard.json()).counts.overdue).toBe(0);
  } finally {
    await manager?.context.close();
    await owner.end();
  }
});
