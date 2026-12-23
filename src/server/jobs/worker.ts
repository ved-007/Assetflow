import "server-only";
import { liveDepartment } from "@/features/custody/department";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { deliverBookingReminder } from "@/features/bookings/reminders";
import { activateAudit } from "@/features/audits/service";
import { notify } from "@/features/inbox/notifications";
import { localDate, systemClock, type Clock } from "@/server/clock";
import { database } from "@/server/db/client";
import { withWorkspace, type WorkspaceTransaction } from "@/server/db/scope";

type Job = { id: string; kind: string; entity_id: string; occurrence: string; attempts: number; lag_ms: number };
type Workspace = { id: string; timezone: string };

async function enqueueOverdue(tx: WorkspaceTransaction, workspace: Workspace, now: Date) {
  const today = localDate(now, workspace.timezone);
  await tx.execute(sql`
    INSERT INTO outbox (workspace_id,kind,entity_id,occurrence,due_at,created_at,updated_at)
    SELECT ${workspace.id},'custody.overdue',id,${today},${now},${now},${now}
    FROM assignments WHERE ended_at IS NULL AND due_on < ${today}
    ON CONFLICT (workspace_id,kind,entity_id,occurrence) DO NOTHING
  `);
}

async function deliverOverdue(tx: WorkspaceTransaction, workspace: Workspace, job: Job, now: Date) {
  const today = localDate(now, workspace.timezone);
  if (job.occurrence !== today) return false;
  const { rows: [assignment] } = await tx.execute<{
    asset_id: string; tag: string; name: string; holder_member_id: string | null; head_id: string | null;
    snapshot_department_id: string | null; due_on: string;
  }>(sql`
    SELECT a.id AS asset_id,a.tag,a.name,x.holder_member_id,d.head_id,${liveDepartment} AS snapshot_department_id,x.due_on::text
    FROM assignments x JOIN assets a ON a.id = x.asset_id AND a.workspace_id = x.workspace_id
    LEFT JOIN departments d ON d.id = ${liveDepartment} AND d.workspace_id = x.workspace_id AND d.active
    WHERE x.id = ${job.entity_id} AND x.ended_at IS NULL AND x.due_on < ${today}
    FOR UPDATE OF x
  `);
  if (!assignment) return false;
  const { rows: managers } = await tx.execute<{ id: string }>(sql`SELECT id FROM memberships WHERE role = 'manager' AND active`);
  const { rows: [event] } = await tx.execute<{ id: string }>(sql`
    INSERT INTO events (workspace_id,actor_label,action,entity_type,entity_id,entity_label,occurred_at,correlation_id,department_id)
    VALUES (${workspace.id},'AssetFlow scheduler','custody.overdue','asset',${assignment.asset_id},
      ${assignment.tag + " · " + assignment.name},${now},${randomUUID()},${assignment.snapshot_department_id}) RETURNING id
  `);
  await notify(tx, workspace.id, now, [assignment.holder_member_id, assignment.head_id, ...managers.map(({ id }) => id)], {
    eventId: event.id, kind: "alert", title: `${assignment.tag} return overdue`,
    message: `${assignment.name} was due back on ${assignment.due_on}.`,
    href: `/custody?due=overdue`, dedupeKey: `overdue:${job.entity_id}:${today}`,
  });
  return true;
}

export async function runScheduledJobs(clock: Clock = systemClock) {
  const now = clock.now();
  const db = database();
  const { rows: workspaces } = await db.execute<Workspace>(sql`SELECT * FROM scheduled_workspaces(${now})`);
  const stats = { claimed: 0, delivered: 0, skipped: 0, failed: 0, exhausted: 0, maxLagMs: 0 };
  for (const workspace of workspaces) {
    const before = { ...stats };
    const lease = randomUUID();
    const until = new Date(now.getTime() + 60_000);
    const jobs = await withWorkspace(db, workspace.id, async (tx) => {
      await enqueueOverdue(tx, workspace, now);
      const { rows } = await tx.execute<Job>(sql`
        WITH due AS (
          SELECT id FROM outbox WHERE completed_at IS NULL AND failed_at IS NULL AND due_at <= ${now}
          AND (leased_until IS NULL OR leased_until <= ${now}) ORDER BY due_at,id LIMIT 30 FOR UPDATE SKIP LOCKED
        )
        UPDATE outbox j SET lease_token = ${lease},leased_until = ${until},attempts = attempts + 1,updated_at = ${now}
        FROM due WHERE j.id = due.id
        RETURNING j.id,j.kind,j.entity_id,j.occurrence,j.attempts,
          round(extract(epoch FROM (${now}::timestamptz - j.due_at)) * 1000)::double precision AS lag_ms
      `);
      return rows;
    });
    for (const job of jobs) {
      stats.claimed++;
      stats.maxLagMs = Math.max(stats.maxLagMs, job.lag_ms);
      try {
        const completed = await withWorkspace(db, workspace.id, async (tx) => {
          if (job.kind === "booking.reminder") await tx.execute(sql`SELECT id FROM bookings WHERE id = ${job.entity_id} FOR SHARE`);
          const { rows } = await tx.execute(sql`
            SELECT id FROM outbox WHERE id = ${job.id} AND lease_token = ${lease} AND completed_at IS NULL FOR UPDATE
          `);
          if (!rows.length) return false;
          let delivered;
          if (job.kind === "custody.overdue") delivered = await deliverOverdue(tx, workspace, job, clock.now());
          else if (job.kind === "booking.reminder") delivered = await deliverBookingReminder(tx, workspace.id, job.entity_id, job.occurrence, clock.now());
          else if (job.kind === "audit.open") delivered = await activateAudit(tx, workspace.id, job.entity_id, clock.now(), workspace.timezone);
          else throw new Error("Unsupported job kind");
          await tx.execute(sql`UPDATE outbox SET completed_at = ${clock.now()},lease_token = NULL,leased_until = NULL,updated_at = ${clock.now()}
            WHERE id = ${job.id} AND lease_token = ${lease}`);
          return delivered;
        });
        if (completed) stats.delivered++;
        else stats.skipped++;
      } catch {
        await withWorkspace(db, workspace.id, async (tx) => {
          const retry = new Date(now.getTime() + Math.min(2 ** job.attempts, 60) * 60_000);
          await tx.execute(sql`UPDATE outbox SET due_at = ${retry},lease_token = NULL,leased_until = NULL,
            failed_at = ${job.attempts >= 5 ? now : null},updated_at = ${now} WHERE id = ${job.id} AND lease_token = ${lease}`);
        });
        stats.failed++;
        if (job.attempts >= 5) stats.exhausted++;
        console.error(JSON.stringify({ error: "JOB_DELIVERY_FAILED", kind: job.kind, attempt: job.attempts, exhausted: job.attempts >= 5 }));
      }
    }
    await withWorkspace(db, workspace.id, async tx => {
      await tx.execute(sql`INSERT INTO job_heartbeat(workspace_id,checked_at,delivered,skipped,failed)
        VALUES (${workspace.id},${now},${stats.delivered-before.delivered},${stats.skipped-before.skipped},${stats.failed-before.failed})
        ON CONFLICT (workspace_id) DO UPDATE SET checked_at = excluded.checked_at,delivered = excluded.delivered,
          skipped = excluded.skipped,failed = excluded.failed WHERE job_heartbeat.checked_at < excluded.checked_at`);
    });
  }
  return stats;
}

export type JobHealth = {
  status: "ok" | "degraded" | "unavailable";
  checkedAt: string | null;
  ageMs: number | null;
  stale: boolean;
  delivered: number;
  skipped: number;
  failed: number;
  pending: number;
  exhausted: number;
  maxLagMs: number;
};

export async function readJobHealth(clock: Clock = systemClock, maxStaleMs = 180_000): Promise<JobHealth> {
  const now = clock.now();
  const db = database();
  const { rows: [workspace] } = await db.execute<Workspace>(sql`SELECT * FROM scheduled_workspaces(${now})`);
  if (!workspace) {
    return {
      status: "unavailable", checkedAt: null, ageMs: null, stale: true,
      delivered: 0, skipped: 0, failed: 0, pending: 0, exhausted: 0, maxLagMs: 0,
    };
  }
  return withWorkspace(db, workspace.id, async (tx) => {
    const { rows: [heartbeat] } = await tx.execute<{
      checked_at: string; delivered: number; skipped: number; failed: number;
    }>(sql`
      SELECT checked_at::text, delivered, skipped, failed
      FROM job_heartbeat WHERE workspace_id = ${workspace.id}
    `);
    const { rows: [queue] } = await tx.execute<{
      pending: number; exhausted: number; max_lag_ms: number;
    }>(sql`
      SELECT
        count(*) FILTER (WHERE completed_at IS NULL AND failed_at IS NULL AND due_at <= ${now})::int AS pending,
        count(*) FILTER (WHERE failed_at IS NOT NULL)::int AS exhausted,
        coalesce(round(max(extract(epoch FROM (${now}::timestamptz - due_at)) * 1000)
          FILTER (WHERE completed_at IS NULL AND failed_at IS NULL AND due_at <= ${now})), 0)::double precision AS max_lag_ms
      FROM outbox
    `);
    const checkedDate = heartbeat ? new Date(heartbeat.checked_at) : null;
    const ageMs = checkedDate ? Math.max(0, now.getTime() - checkedDate.getTime()) : null;
    const stale = ageMs === null || ageMs > maxStaleMs;
    const delivered = Number(heartbeat?.delivered ?? 0);
    const skipped = Number(heartbeat?.skipped ?? 0);
    const failed = Number(heartbeat?.failed ?? 0);
    const pending = Number(queue?.pending ?? 0);
    const exhausted = Number(queue?.exhausted ?? 0);
    const maxLagMs = Number(queue?.max_lag_ms ?? 0);
    return {
      status: !stale && failed === 0 && exhausted === 0 ? "ok" : "degraded",
      checkedAt: checkedDate ? checkedDate.toISOString() : null,
      ageMs,
      stale,
      delivered,
      skipped,
      failed,
      pending,
      exhausted,
      maxLagMs,
    };
  });
}
