import "server-only";
import { liveDepartment } from "@/features/custody/department";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/server/auth/actor";
import { localDate, systemClock, type Clock } from "@/server/clock";
import { database } from "@/server/db/client";
import { forbidden, missing } from "@/server/db/commands";
import { decodeCursor, encodeCursor } from "@/server/db/cursors";
import { withWorkspace } from "@/server/db/scope";
import { affectedBookings, type RepairRow, type RepairState } from "./service";

export type RepairDisplay = Omit<RepairRow, "opened_at"> & {
  opened_at: string; tag: string; name: string; location: string; holder: string | null; approved_at: string | null;
};
export type RepairAsset = { id: string; tag: string; name: string; version: number };

const pgTimestamp = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;
const repairCursorSchema = z.strictObject({
  priorityRank: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  openedAt: z.string().regex(pgTimestamp),
  id: z.uuid(),
});

export function maintenanceScope(actor: Actor) {
  return sql`(${actor.role === "manager"} OR r.reporter_id = ${actor.id} OR r.technician_id = ${actor.id}
    OR (${actor.role === "head"} AND a.home_department_id = ${actor.departmentId}))`;
}

export function maintenanceOnDay(day: string, timezone: string) {
  return sql`r.approved_at < ((${day}::date + 1)::timestamp AT TIME ZONE ${timezone})
    AND (r.resolved_at IS NULL OR r.resolved_at > (${day}::date::timestamp AT TIME ZONE ${timezone}))`;
}

export async function maintenanceData(
  actor: Actor,
  filters: {
    repair?: string; asset?: string; state?: RepairState; today?: boolean;
    assetQ?: string; cursor?: string; limit?: number;
  } = {},
  clock: Clock = systemClock,
) {
  const now = clock.now();
  const today = localDate(now, actor.timezone);
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);
  const cursor = decodeCursor(filters.cursor, repairCursorSchema);
  const assetSearch = filters.assetQ?.trim().toLowerCase() ?? "";
  const priorityRank = sql`CASE r.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END`;
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows } = await tx.execute<RepairRow & {
      tag: string; name: string; location: string; holder: string | null; approved_at: string | Date | null;
      priority_rank: 1 | 2 | 3 | 4; opened_at_cursor: string;
    }>(sql`
      SELECT r.*,a.tag,a.name,a.location,
        ${priorityRank} AS priority_rank,r.opened_at::text AS opened_at_cursor,
        CASE WHEN ${actor.role === "manager"} OR x.holder_member_id = ${actor.id}
          OR (${actor.role === "head"} AND ${liveDepartment} = ${actor.departmentId}) THEN x.snapshot_holder END AS holder
      FROM repairs r JOIN assets a ON a.id = r.asset_id AND a.workspace_id = r.workspace_id
      LEFT JOIN assignments x ON x.asset_id = a.id AND x.workspace_id = a.workspace_id AND x.ended_at IS NULL
      WHERE ${maintenanceScope(actor)}
        AND (${filters.repair ?? null}::uuid IS NULL OR r.id = ${filters.repair ?? null})
        AND (${filters.asset ?? null}::uuid IS NULL OR a.id = ${filters.asset ?? null})
        AND (${filters.state ?? null}::text IS NULL OR r.state = ${filters.state ?? null})
        AND ${filters.today ? maintenanceOnDay(today, actor.timezone) : sql`true`}
        AND ${cursor ? sql`(${priorityRank} > ${cursor.priorityRank}::int
          OR (${priorityRank} = ${cursor.priorityRank}::int AND (r.opened_at < ${cursor.openedAt}::timestamptz
            OR (r.opened_at = ${cursor.openedAt}::timestamptz AND r.id > ${cursor.id}::uuid))))` : sql`true`}
      ORDER BY ${priorityRank},r.opened_at DESC,r.id LIMIT ${limit + 1}
    `);
    const last = rows.at(limit - 1);
    const next = rows.length > limit && last
      ? encodeCursor({ priorityRank: last.priority_rank, openedAt: last.opened_at_cursor, id: last.id })
      : null;
    const { rows: assetRows } = await tx.execute<RepairAsset>(sql`
      SELECT id,tag,name,version FROM assets WHERE lifecycle IS NULL
        AND (${!assetSearch} OR id = ${filters.asset ?? null}::uuid
          OR position(${assetSearch} IN lower(tag)) > 0
          OR position(${assetSearch} IN lower(name)) > 0
          OR position(${assetSearch} IN coalesce(lower(serial), '')) > 0)
      ORDER BY (id = ${filters.asset ?? null}::uuid) DESC NULLS LAST,tag,id LIMIT 101
    `);
    const assets = assetRows.slice(0, 100);
    const hasMoreAssets = assetRows.length > 100;
    const { rows: technicians } = actor.role === "manager" ? await tx.execute<{ id: string; name: string }>(sql`
      SELECT id,display_name AS name FROM memberships WHERE active ORDER BY lower(display_name),id
    `) : { rows: [] };
    const repairs: RepairDisplay[] = rows.slice(0, limit).map((row) => {
      const repair: RepairDisplay = { ...row, opened_at: new Date(row.opened_at).toISOString(),
        approved_at: row.approved_at ? new Date(row.approved_at).toISOString() : null };
      delete (repair as { priority_rank?: unknown }).priority_rank;
      delete (repair as { opened_at_cursor?: unknown }).opened_at_cursor;
      return repair;
    });
    return { repairs, next, assets, hasMoreAssets, technicians, refreshedAt: now.toISOString() };
  });
}

export async function previewImpact(actor: Actor, id: string, clock: Clock = systemClock) {
  if (actor.role !== "manager") forbidden("Only an Asset Manager can review booking impact.");
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows: [repair] } = await tx.execute<{ asset_id: string; version: number; reporter_id: string }>(sql`
      SELECT asset_id,version,reporter_id FROM repairs WHERE id = ${id} AND state = 'pending'
    `);
    if (!repair) missing("repair");
    if (repair.reporter_id === actor.id) forbidden("Ask a different Asset Manager to review your report.");
    const affected = await affectedBookings(tx, repair.asset_id, clock.now());
    return { version: repair.version, affected: affected.map(({ id: bookingId, version, startsAt, endsAt, ongoing }) =>
      ({ id: bookingId, version, startsAt, endsAt, ongoing })) };
  });
}
