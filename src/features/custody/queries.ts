import "server-only";
import { activeRepair } from "@/features/maintenance/availability";
import { liveDepartment } from "@/features/custody/department";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { decodeCursor, encodeCursor } from "@/server/db/cursors";
import { withWorkspace } from "@/server/db/scope";
import { addLocalDays, localDate, systemClock, type Clock } from "@/server/clock";
import type { CustodyRequest } from "./service";

export type CustodyAsset = { id: string; tag: string; name: string; version: number; assignment_id: string | null; own: boolean;
  holder: string | null; department: string | null; due_on: string | null };
export type PersonChoice = { id: string; name: string; department: string | null };
export type RequestDisplay = CustodyRequest & {
  tag: string; name: string; decision: boolean; can_review: boolean; created_at: string; return_condition: string | null;
};
export type ReturnDisplay = { asset_id: string; tag: string; name: string; holder: string; due_on: string };

const requestCursorSchema = z.strictObject({ pending: z.boolean(), createdAt: z.string().min(1), id: z.uuid() });
const returnsCursorSchema = z.strictObject({ dueOn: z.iso.date(), tag: z.string().max(120), id: z.uuid() });

export function custodyReviewScope(actor: Actor) {
  return sql`(
    r.requester_id <> ${actor.id} AND r.target_member_id IS DISTINCT FROM ${actor.id}::uuid
    AND d.head_id IS DISTINCT FROM ${actor.id}::uuid
    AND (${actor.role === "manager"} OR (${actor.role === "head"} AND r.review_department_id = ${actor.departmentId}
      AND EXISTS (SELECT id FROM departments WHERE head_id = ${actor.id} AND id = r.review_department_id AND active)))
  )`;
}

export async function custodyData(
  actor: Actor,
  filters: {
    request?: string; item?: string; due?: string; type?: string; review?: boolean;
    assetQ?: string; requestCursor?: string; returnsCursor?: string; limit?: number;
  } = {},
  clock: Clock = systemClock,
) {
  const now = clock.now();
  const today = localDate(now, actor.timezone);
  const upcoming = addLocalDays(today, 6);
  const manager = actor.role === "manager";
  const head = actor.role === "head" && Boolean(actor.departmentId);
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);
  const assetSearch = filters.assetQ?.trim().toLowerCase() ?? "";
  const reqCursor = decodeCursor(filters.requestCursor, requestCursorSchema);
  const retCursor = decodeCursor(filters.returnsCursor, returnsCursorSchema);
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows: assets } = await tx.execute<CustodyAsset>(sql`
      SELECT a.id,a.tag,a.name,a.version,CASE WHEN ${manager} OR a.id = ${filters.item ?? null} OR x.holder_member_id = ${actor.id} THEN x.id END AS assignment_id,
        CASE WHEN ${manager} OR a.id = ${filters.item ?? null} OR x.holder_member_id = ${actor.id} THEN x.snapshot_holder END AS holder,
        CASE WHEN ${manager} OR a.id = ${filters.item ?? null} OR x.holder_member_id = ${actor.id} THEN (SELECT name FROM departments WHERE id = ${liveDepartment}) END AS department,
        CASE WHEN ${manager} OR x.holder_member_id = ${actor.id} THEN x.due_on::text END AS due_on, coalesce(x.holder_member_id = ${actor.id} OR (${head} AND x.holder_department_id = ${actor.departmentId}), false) AS own
      FROM assets a LEFT JOIN assignments x ON x.workspace_id = a.workspace_id AND x.asset_id = a.id AND x.ended_at IS NULL
      WHERE NOT a.bookable AND a.lifecycle IS NULL AND NOT ${activeRepair(sql`a.id`)}
        AND (${!assetSearch} OR a.id = ${filters.item ?? null} OR position(${assetSearch} IN lower(a.tag)) > 0
          OR position(${assetSearch} IN lower(a.name)) > 0 OR position(${assetSearch} IN coalesce(lower(a.serial), '')) > 0)
      ORDER BY (a.id = ${filters.item ?? null}) DESC NULLS LAST,a.tag,a.id LIMIT 100
    `);
    const { rows: members } = await tx.execute<PersonChoice>(sql`
      SELECT m.id,m.display_name AS name,d.name AS department FROM memberships m LEFT JOIN departments d ON d.id = m.department_id
      WHERE m.active AND (m.id = ${actor.id} OR ${manager} OR (${Boolean(actor.departmentId)} AND m.department_id = ${actor.departmentId}))
      ORDER BY lower(m.display_name),m.id
    `);
    const { rows: departments } = await tx.execute<{ id: string; name: string }>(sql`
      SELECT id,name FROM departments WHERE active AND (${manager} OR (${head} AND id = ${actor.departmentId}))
      ORDER BY lower(name),id
    `);
    const reviewer = custodyReviewScope(actor);
    const { rows: requestRows } = await tx.execute<RequestDisplay & { pending: boolean }>(sql`
      SELECT r.*,r.expected_return_on::text,r.created_at::text,a.name,a.tag,x.return_condition,r.state = 'requested' AS decision,
        (r.state = 'requested') AS pending, ${reviewer} AS can_review
      FROM custody_requests r JOIN assets a ON a.id = r.asset_id AND a.workspace_id = r.workspace_id
      LEFT JOIN assignments x ON x.id = r.source_assignment_id AND x.workspace_id = r.workspace_id
      LEFT JOIN departments d ON d.id = r.target_department_id AND d.workspace_id = r.workspace_id AND d.active
      WHERE (${manager} OR r.requester_id = ${actor.id} OR r.target_member_id = ${actor.id} OR x.holder_member_id = ${actor.id}
        OR (${head} AND (r.review_department_id = ${actor.departmentId} OR ${liveDepartment} = ${actor.departmentId})))
      AND (${filters.request ?? null}::uuid IS NULL OR r.id = ${filters.request ?? null})
      AND (${filters.type ?? null}::text IS NULL OR (r.type = ${filters.type ?? null} AND r.state = 'requested'))
      AND (${!filters.review} OR (r.state = 'requested' AND ${reviewer}))
      AND ${reqCursor ? sql`((r.state = 'requested') < ${reqCursor.pending}
        OR ((r.state = 'requested') = ${reqCursor.pending} AND (r.created_at < ${reqCursor.createdAt}::timestamptz
          OR (r.created_at = ${reqCursor.createdAt}::timestamptz AND r.id > ${reqCursor.id}::uuid))))` : sql`true`}
      ORDER BY (r.state = 'requested') DESC,r.created_at DESC,r.id LIMIT ${limit + 1}
    `);
    const lastRequest = requestRows.at(limit - 1);
    const requests = requestRows.slice(0, limit);
    const nextRequests = requestRows.length > limit && lastRequest
      ? encodeCursor({ pending: lastRequest.pending, createdAt: lastRequest.created_at, id: lastRequest.id })
      : null;
    const { rows: returnRows } = await tx.execute<ReturnDisplay & { assignment_id: string }>(sql`
      SELECT x.id AS assignment_id,a.id AS asset_id,a.tag,a.name,x.snapshot_holder AS holder,x.due_on::text
      FROM assignments x JOIN assets a ON a.id = x.asset_id AND a.workspace_id = x.workspace_id
      WHERE x.ended_at IS NULL AND x.due_on IS NOT NULL
      AND (x.holder_member_id = ${actor.id} OR ${manager} OR ${actor.role === "admin"} OR (${head} AND ${liveDepartment} = ${actor.departmentId}))
      AND ${filters.due === "overdue" ? sql`x.due_on < ${today}` : sql`x.due_on BETWEEN ${today} AND ${upcoming}`}
      AND ${retCursor ? sql`(x.due_on > ${retCursor.dueOn}::date
        OR (x.due_on = ${retCursor.dueOn}::date AND (a.tag > ${retCursor.tag}
          OR (a.tag = ${retCursor.tag} AND x.id > ${retCursor.id}::uuid))))` : sql`true`}
      ORDER BY x.due_on,a.tag,x.id LIMIT ${limit + 1}
    `);
    const lastReturn = returnRows.at(limit - 1);
    const returns = returnRows.slice(0, limit);
    const nextReturns = returnRows.length > limit && lastReturn
      ? encodeCursor({ dueOn: lastReturn.due_on, tag: lastReturn.tag, id: lastReturn.assignment_id })
      : null;
    return { assets, members, departments, requests, returns, nextRequests, nextReturns, refreshedAt: now.toISOString() };
  });
}

export async function assignmentHistory(actor: Actor, assetId: string) {
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows } = await tx.execute<{
      id: string; holder: string; department: string | null; starts_at: string; ended_at: string | null; due_on: string | null; return_condition: string | null;
    }>(sql`
      SELECT id,snapshot_holder AS holder,snapshot_department AS department,starts_at::text,ended_at::text,due_on::text,return_condition
      FROM assignments x WHERE asset_id = ${assetId} AND (
        ${actor.role === "manager" || actor.role === "admin"} OR holder_member_id = ${actor.id}
        OR (${actor.role === "head"} AND (CASE WHEN x.ended_at IS NULL THEN ${liveDepartment} ELSE x.snapshot_department_id END) = ${actor.departmentId})
      ) ORDER BY starts_at DESC,id LIMIT 50
    `);
    return rows;
  });
}
