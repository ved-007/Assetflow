import "server-only";
import { liveDepartment } from "@/features/custody/department";
import { sql } from "drizzle-orm";
import type { Actor } from "@/server/auth/actor";
import { addLocalDays, localDate, systemClock, type Clock } from "@/server/clock";
import { database } from "@/server/db/client";
import { withWorkspace } from "@/server/db/scope";
import { activeRepair } from "@/features/maintenance/availability";
import { maintenanceOnDay, maintenanceScope } from "@/features/maintenance/queries";
import { visibleState } from "@/features/assets/status";
import { custodyReviewScope } from "./queries";

export type DashboardHolding = {
  asset_id: string; tag: string; name: string; holder: string; department: string | null;
  due_on: string | null; overdue: boolean; own: boolean;
};
export type DashboardRequest = {
  id: string; asset_id: string; tag: string; name: string; type: "allocation" | "transfer" | "return";
  expected_return_on: string | null; requester_label: string; source_label: string | null; target_label: string | null;
};
export type DashboardRepair = {
  id: string; asset_id: string; tag: string; name: string; priority: string; reporter_label: string; description: string;
};
export type DashboardFinding = {
  id: string; cycle_id: string; cycle_name: string; expected_tag: string; expected_name: string; kind: string;
};
export type DashboardAdminChecks = {
  active_departments: number; active_categories: number; inactive_departments: number; inactive_categories: number;
  departments_missing_head: number; unappointed_heads: number;
  cycles: { id: string; name: string; state: "scheduled" | "open"; opens_on: string; closes_on: string; has_independent_manager: boolean }[];
};

export async function operationalDashboard(actor: Actor, clock: Clock = systemClock) {
  const now = clock.now();
  const today = localDate(now, actor.timezone);
  const until = addLocalDays(today, 6);
  const org = actor.role === "admin" || actor.role === "manager";
  const manager = actor.role === "manager";
  const head = actor.role === "head" && Boolean(actor.departmentId);
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const scope = sql`(${org} OR x.holder_member_id = ${actor.id} OR (${head} AND ${liveDepartment} = ${actor.departmentId}))`;
    const { rows: [counts] } = await tx.execute<{
      available: number; allocated: number; overdue: number; upcoming: number; transfers: number; decisions: number;
      active_bookings: number; maintenance: number; pending_repairs: number; open_findings: number;
      pending_transfers_review: number; pending_returns_review: number; pending_allocations_review: number;
      my_open_requests: number;
    }>(sql`
      WITH inventory AS (
        SELECT ${visibleState(now, activeRepair(sql`a.id`))} AS status, (${scope}) AS in_scope
        FROM assets a LEFT JOIN assignments x ON x.asset_id = a.id AND x.workspace_id = a.workspace_id AND x.ended_at IS NULL
        WHERE a.lifecycle IS NULL OR ${scope} OR (${head} AND a.home_department_id = ${actor.departmentId})
      ), returns AS (SELECT due_on FROM assignments x WHERE ended_at IS NULL AND due_on IS NOT NULL AND ${scope}),
      visible_transfers AS (
        SELECT r.id FROM custody_requests r LEFT JOIN assignments x ON x.id = r.source_assignment_id
        WHERE r.type = 'transfer' AND r.state = 'requested'
          AND (${manager} OR r.requester_id = ${actor.id} OR r.target_member_id = ${actor.id} OR x.holder_member_id = ${actor.id}
            OR (${head} AND (r.review_department_id = ${actor.departmentId} OR ${liveDepartment} = ${actor.departmentId})))
      ), decisions AS (
        SELECT r.id, r.type FROM custody_requests r
        LEFT JOIN departments d ON d.id = r.target_department_id AND d.workspace_id = r.workspace_id AND d.active
        WHERE r.state = 'requested' AND ${custodyReviewScope(actor)}
      )
      SELECT (SELECT count(*)::int FROM inventory WHERE status = 'Available') AS available,
        (SELECT count(*)::int FROM inventory WHERE status = 'Allocated' AND in_scope) AS allocated,
        (SELECT count(*)::int FROM returns WHERE due_on < ${today}) AS overdue,
        (SELECT count(*)::int FROM returns WHERE due_on BETWEEN ${today} AND ${until}) AS upcoming,
        (SELECT count(*)::int FROM visible_transfers) AS transfers,
        (SELECT count(*)::int FROM decisions) AS decisions,
        (SELECT count(*)::int FROM decisions WHERE type = 'transfer') AS pending_transfers_review,
        (SELECT count(*)::int FROM decisions WHERE type = 'return') AS pending_returns_review,
        (SELECT count(*)::int FROM decisions WHERE type = 'allocation') AS pending_allocations_review,
        (SELECT count(*)::int FROM custody_requests r WHERE r.state = 'requested'
          AND (r.requester_id = ${actor.id} OR r.target_member_id = ${actor.id})) AS my_open_requests,
        (SELECT count(*)::int FROM repairs r
          WHERE ${manager} AND r.state = 'pending' AND r.reporter_id <> ${actor.id}) AS pending_repairs,
        (SELECT count(*)::int FROM findings f JOIN audit_cycles c ON c.id = f.cycle_id AND c.workspace_id = f.workspace_id
          WHERE ${manager} AND f.state = 'pending' AND c.state = 'open'
            AND NOT EXISTS (SELECT 1 FROM audit_assignees aa WHERE aa.cycle_id = c.id AND aa.member_id = ${actor.id})) AS open_findings,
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
    const { rows: holdings } = await tx.execute<DashboardHolding>(sql`
      SELECT a.id AS asset_id, a.tag, a.name, x.snapshot_holder AS holder,
        (SELECT name FROM departments WHERE id = ${liveDepartment}) AS department,
        x.due_on::text, coalesce(x.due_on < ${today}, false) AS overdue,
        coalesce(x.holder_member_id = ${actor.id}, false) AS own
      FROM assignments x JOIN assets a ON a.id = x.asset_id AND a.workspace_id = x.workspace_id
      WHERE x.ended_at IS NULL AND (x.holder_member_id = ${actor.id} OR (${head} AND ${liveDepartment} = ${actor.departmentId}))
      ORDER BY (x.due_on < ${today}) DESC NULLS LAST, x.due_on ASC NULLS LAST, a.tag, x.id LIMIT 8
    `);
    const { rows: myRequests } = await tx.execute<DashboardRequest>(sql`
      SELECT r.id, r.asset_id, a.tag, a.name, r.type, r.expected_return_on::text,
        r.requester_label, r.source_label, r.target_label
      FROM custody_requests r JOIN assets a ON a.id = r.asset_id AND a.workspace_id = r.workspace_id
      WHERE r.state = 'requested' AND (r.requester_id = ${actor.id} OR r.target_member_id = ${actor.id})
      ORDER BY r.created_at DESC, r.id LIMIT 5
    `);
    const { rows: reviewCustody } = manager || head ? await tx.execute<DashboardRequest>(sql`
      SELECT r.id, r.asset_id, a.tag, a.name, r.type, r.expected_return_on::text,
        r.requester_label, r.source_label, r.target_label
      FROM custody_requests r JOIN assets a ON a.id = r.asset_id AND a.workspace_id = r.workspace_id
      LEFT JOIN departments d ON d.id = r.target_department_id AND d.workspace_id = r.workspace_id AND d.active
      WHERE r.state = 'requested' AND ${custodyReviewScope(actor)}
      ORDER BY r.created_at DESC, r.id LIMIT 5
    `) : { rows: [] as DashboardRequest[] };
    const { rows: reviewRepairs } = manager ? await tx.execute<DashboardRepair>(sql`
      SELECT r.id, r.asset_id, a.tag, a.name, r.priority, r.reporter_label, r.description
      FROM repairs r JOIN assets a ON a.id = r.asset_id AND a.workspace_id = r.workspace_id
      WHERE r.state = 'pending' AND r.reporter_id <> ${actor.id}
      ORDER BY CASE r.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END, r.opened_at, r.id LIMIT 5
    `) : { rows: [] as DashboardRepair[] };
    const { rows: reviewFindings } = manager ? await tx.execute<DashboardFinding>(sql`
      SELECT f.id, f.cycle_id, c.name AS cycle_name, i.expected_tag, i.expected_name, f.kind
      FROM findings f JOIN audit_cycles c ON c.id = f.cycle_id AND c.workspace_id = f.workspace_id
      JOIN audit_items i ON i.id = f.item_id AND i.workspace_id = f.workspace_id
      WHERE f.state = 'pending' AND c.state = 'open'
        AND NOT EXISTS (SELECT 1 FROM audit_assignees aa WHERE aa.cycle_id = c.id AND aa.member_id = ${actor.id})
      ORDER BY c.closes_on, i.expected_tag, f.id LIMIT 5
    `) : { rows: [] as DashboardFinding[] };
    const headAppointed = head ? (await tx.execute<{ appointed: boolean }>(sql`
      SELECT EXISTS (SELECT 1 FROM departments WHERE id = ${actor.departmentId}::uuid AND head_id = ${actor.id} AND active) AS appointed
    `)).rows[0]?.appointed ?? false : false;
    let adminChecks: DashboardAdminChecks | null = null;
    if (actor.role === "admin") {
      const { rows: [summary] } = await tx.execute<Omit<DashboardAdminChecks, "cycles">>(sql`
        SELECT
          (SELECT count(*)::int FROM departments WHERE active) AS active_departments,
          (SELECT count(*)::int FROM departments WHERE NOT active) AS inactive_departments,
          (SELECT count(*)::int FROM categories WHERE active) AS active_categories,
          (SELECT count(*)::int FROM categories WHERE NOT active) AS inactive_categories,
          (SELECT count(*)::int FROM departments WHERE active AND head_id IS NULL) AS departments_missing_head,
          (SELECT count(*)::int FROM memberships m WHERE m.active AND m.role = 'head'
            AND NOT EXISTS (SELECT 1 FROM departments d WHERE d.head_id = m.id AND d.active)) AS unappointed_heads
      `);
      const { rows: cycles } = await tx.execute<DashboardAdminChecks["cycles"][number]>(sql`
        SELECT c.id, c.name, c.state, c.opens_on::text, c.closes_on::text,
          EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id = c.workspace_id AND m.active AND m.role = 'manager'
            AND NOT EXISTS (SELECT 1 FROM audit_assignees aa WHERE aa.cycle_id = c.id AND aa.member_id = m.id)) AS has_independent_manager
        FROM audit_cycles c WHERE c.state IN ('scheduled', 'open')
        ORDER BY CASE c.state WHEN 'open' THEN 1 ELSE 2 END, c.closes_on, c.id LIMIT 5
      `);
      adminChecks = { ...summary, cycles };
    }
    return {
      counts,
      activity,
      nextBooking,
      holdings,
      myRequests,
      pendingReviews: { custody: reviewCustody, repairs: reviewRepairs, findings: reviewFindings },
      headAppointed,
      adminChecks,
      refreshedAt: now.toISOString(),
    };
  });
}
