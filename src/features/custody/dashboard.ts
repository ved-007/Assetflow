import "server-only";
import { sql } from "drizzle-orm";
import type { Actor } from "@/server/auth/actor";
import { addLocalDays, localDate, systemClock, type Clock } from "@/server/clock";
import { database } from "@/server/db/client";
import { withWorkspace } from "@/server/db/scope";
import { activeRepair } from "@/features/maintenance/availability";
import { maintenanceOnDay, maintenanceScope } from "@/features/maintenance/queries";
import { visibleState } from "@/features/assets/status";
import { custodyReviewScope } from "./queries";

export async function operationalDashboard(actor: Actor, clock: Clock = systemClock) {
  const now = clock.now();
  const today = localDate(now, actor.timezone);
  const until = addLocalDays(today, 6);
  const org = actor.role === "admin" || actor.role === "manager";
  const head = actor.role === "head" && Boolean(actor.departmentId);
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const scope = sql`(${org} OR x.holder_member_id = ${actor.id} OR (${head} AND x.snapshot_department_id = ${actor.departmentId}))`;
    const { rows: [counts] } = await tx.execute<{ available: number; allocated: number; overdue: number; upcoming: number; transfers: number; decisions: number; active_bookings: number; maintenance: number }>(sql`
      WITH inventory AS (
        SELECT ${visibleState(now, activeRepair(sql`a.id`))} AS status
        FROM assets a LEFT JOIN assignments x ON x.asset_id = a.id AND x.workspace_id = a.workspace_id AND x.ended_at IS NULL
        WHERE a.lifecycle IS NULL OR ${scope} OR (${head} AND a.home_department_id = ${actor.departmentId})
      ), returns AS (SELECT due_on FROM assignments x WHERE ended_at IS NULL AND due_on IS NOT NULL AND ${scope}),
      visible_transfers AS (
        SELECT r.id FROM custody_requests r LEFT JOIN assignments x ON x.id = r.source_assignment_id
        WHERE r.type = 'transfer' AND r.state = 'requested'
          AND (${actor.role === "manager"} OR r.requester_id = ${actor.id} OR r.target_member_id = ${actor.id} OR x.holder_member_id = ${actor.id}
            OR (${head} AND (r.review_department_id = ${actor.departmentId} OR x.holder_department_id = ${actor.departmentId})))
      ), decisions AS (
        SELECT r.id FROM custody_requests r
        LEFT JOIN departments d ON d.id = r.target_department_id AND d.workspace_id = r.workspace_id AND d.active
        WHERE r.state = 'requested' AND ${custodyReviewScope(actor)}
      )
      SELECT (SELECT count(*)::int FROM inventory WHERE status = 'Available') AS available,
        (SELECT count(*)::int FROM inventory WHERE status = 'Allocated') AS allocated,
        (SELECT count(*)::int FROM returns WHERE due_on < ${today}) AS overdue,
        (SELECT count(*)::int FROM returns WHERE due_on BETWEEN ${today} AND ${until}) AS upcoming,
        (SELECT count(*)::int FROM visible_transfers) AS transfers,
        (SELECT count(*)::int FROM decisions) AS decisions,
        (SELECT count(DISTINCT r.asset_id)::int FROM repairs r JOIN assets a ON a.id = r.asset_id
          WHERE ${maintenanceOnDay(today, actor.timezone)} AND ${maintenanceScope(actor)}) AS maintenance,
        (SELECT count(*)::int FROM bookings WHERE cancelled_at IS NULL AND starts_at <= ${now} AND ends_at > ${now}
          AND (${org} OR organizer_id = ${actor.id} OR (${head} AND department_id = ${actor.departmentId}))) AS active_bookings
    `);
    const { rows: activity } = await tx.execute<{ id: string; action: string; entity_label: string; occurred_at: string }>(sql`
      SELECT e.id,e.action,e.entity_label,e.occurred_at::text FROM events e
      WHERE ${org} OR e.actor_id = ${actor.id} OR (${head} AND e.department_id = ${actor.departmentId})
        OR EXISTS(SELECT id FROM notifications WHERE recipient_id = ${actor.id} AND event_id = e.id)
      ORDER BY e.occurred_at DESC,e.id LIMIT 5
    `);
    const { rows: [nextBooking] } = await tx.execute<{ asset_id: string; tag: string; name: string; starts_at: string; ends_at: string }>(sql`
      SELECT a.id AS asset_id,a.tag,a.name,b.starts_at::text,b.ends_at::text
      FROM bookings b JOIN assets a ON a.id = b.asset_id AND a.workspace_id = b.workspace_id
      WHERE b.cancelled_at IS NULL AND b.starts_at > ${now}
        AND (${org} OR b.organizer_id = ${actor.id} OR (${head} AND b.department_id = ${actor.departmentId}))
      ORDER BY b.starts_at,b.id LIMIT 1
    `);
    return { counts, activity, nextBooking, refreshedAt: now.toISOString() };
  });
}
