import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { decodeCursor, encodeCursor } from "@/server/db/cursors";
import { withWorkspace } from "@/server/db/scope";

const auditCursorSchema = z.strictObject({
  stateRank: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  opensOn: z.iso.date(),
  id: z.uuid(),
});

export type AuditCycle = { id: string; name: string; scope_label: string; state: "scheduled" | "open" | "closed";
  opens_on: string; closes_on: string; version: number; assigned: boolean; count: number; checked: number };
export type AuditItem = {
  revisions: { version: number; observed: string; by: string; at: string; attachment: string | null; notes: string | null; location: string | null;
    reviews: { kind: string; state: string; reviewer: string | null; reason: string | null }[] }[];
  id: string; asset_id: string; expected_tag: string; expected_name: string; expected_location: string; expected_holder: string | null;
  observed: "verified" | "missing" | "damaged" | null; observed_location: string | null; notes: string | null;
  version: number; asset_version: number; stale: boolean; verifier_label: string | null; attachment_id: string | null;
};
export type Finding = { id: string; item_id: string; expected_tag: string; expected_name: string; observed_location: string | null;
  expected_location: string; attachment_id: string | null; notes: string | null; version: number; kind: "missing" | "damaged" | "location" | "reversal";
  state: "pending" | "confirmed" | "dismissed"; reviewer_label: string | null; decision_reason: string | null };

function assignment(actor: Actor) {
  return sql`EXISTS (SELECT id FROM audit_assignees aa WHERE aa.cycle_id = c.id AND aa.active AND aa.member_id = ${actor.id})`;
}

function cycleProjection(actor: Actor) {
  return sql`c.id,c.name,c.scope_label,c.state,c.opens_on::text,c.closes_on::text,c.version,${assignment(actor)} AS assigned,
    (SELECT count(*)::int FROM audit_items i WHERE i.cycle_id = c.id) AS count,
    (SELECT count(*)::int FROM audit_items i WHERE i.cycle_id = c.id AND i.observed IS NOT NULL) AS checked`;
}

export async function audits(actor: Actor, options: { cursor?: string; limit?: number } = {}) {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const cursor = decodeCursor(options.cursor, auditCursorSchema);
  const stateRank = sql`CASE c.state WHEN 'open' THEN 1 WHEN 'scheduled' THEN 2 ELSE 3 END`;
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows } = await tx.execute<AuditCycle & { state_rank: 1 | 2 | 3 }>(sql`
      SELECT ${cycleProjection(actor)},${stateRank} AS state_rank FROM audit_cycles c
      WHERE (${actor.role === "admin" || actor.role === "manager"} OR ${assignment(actor)})
        AND ${cursor ? sql`(${stateRank} > ${cursor.stateRank}::int
          OR (${stateRank} = ${cursor.stateRank}::int AND (c.opens_on < ${cursor.opensOn}::date
            OR (c.opens_on = ${cursor.opensOn}::date AND c.id > ${cursor.id}::uuid))))` : sql`true`}
      ORDER BY ${stateRank},c.opens_on DESC,c.id LIMIT ${limit + 1}
    `);
    const last = rows.at(limit - 1);
    const next = rows.length > limit && last
      ? encodeCursor({ stateRank: last.state_rank, opensOn: last.opens_on, id: last.id })
      : null;
    const cycles: AuditCycle[] = rows.slice(0, limit).map((row) => ({
      id: row.id, name: row.name, scope_label: row.scope_label, state: row.state,
      opens_on: row.opens_on, closes_on: row.closes_on, version: row.version,
      assigned: row.assigned, count: row.count, checked: row.checked,
    }));
    if (actor.role !== "admin") return { cycles, next, locations: [], members: [] };
    const { rows: locations } = await tx.execute<{ name: string }>(sql`
      SELECT DISTINCT location AS name FROM assets WHERE lifecycle IS DISTINCT FROM 'disposed' ORDER BY name
    `);
    const { rows: members } = await tx.execute<{ id: string; name: string }>(sql`
      SELECT id,display_name AS name FROM memberships WHERE active ORDER BY lower(display_name),id
    `);
    return { cycles, next, locations, members };
  });
}

export async function auditDetail(actor: Actor, id: string) {
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows: [cycle] } = await tx.execute<AuditCycle>(sql`
      SELECT ${cycleProjection(actor)} FROM audit_cycles c WHERE c.id = ${id}
      AND (${actor.role === "admin" || actor.role === "manager"} OR ${assignment(actor)})
    `);
    if (!cycle) return null;
    const { rows: items } = await tx.execute<AuditItem>(sql`
      SELECT i.id,i.asset_id,i.expected_tag,i.expected_name,i.expected_location,i.expected_holder,i.observed,
        i.observed_location,i.notes,i.revisions,i.version,i.verifier_label,i.attachment_id,a.version AS asset_version,
        (i.observed IS NOT NULL AND ${cycle.state === "open"} AND i.observed_asset_version <> a.version) AS stale
      FROM audit_items i JOIN assets a ON a.id = i.asset_id AND a.workspace_id = i.workspace_id
      WHERE i.cycle_id = ${id} ORDER BY i.expected_tag,i.id
    `);
    const { rows: findings } = await tx.execute<Finding>(sql`
      SELECT f.id,f.item_id,f.version,f.kind,f.state,f.reviewer_label,f.decision_reason,i.expected_tag,i.expected_name,
        i.notes,i.expected_location,i.observed_location,i.attachment_id
      FROM findings f JOIN audit_items i ON i.id = f.item_id AND i.workspace_id = f.workspace_id
      WHERE f.cycle_id = ${id} AND f.state <> 'superseded' ORDER BY i.expected_tag,f.kind,f.id
    `);
    const { rows: assignees } = await tx.execute<{ member_id: string; member_label: string }>(sql`
      SELECT member_id,member_label FROM audit_assignees WHERE active AND cycle_id = ${id} ORDER BY member_label,member_id
    `);
    const { rows: corrections } = await tx.execute<{ id: string; actor_label: string; reason: string; created_at: string }>(sql`
      SELECT id,actor_label,reason,created_at::text FROM audit_corrections WHERE cycle_id = ${id} ORDER BY created_at,id
    `);
    const { rows: replacements } = actor.role === "admin" && cycle.state !== "closed" ? await tx.execute<{ id: string; name: string }>(sql`
      SELECT id, display_name AS name FROM memberships m WHERE active AND NOT EXISTS (
        SELECT 1 FROM audit_assignees aa WHERE aa.cycle_id = ${id} AND aa.member_id = m.id AND aa.active)
      ORDER BY display_name,id`) : { rows: [] };
    const canReview = actor.role === "manager" && cycle.state === "open" && !(await tx.execute(sql`
      SELECT 1 FROM audit_assignees WHERE cycle_id = ${id} AND member_id = ${actor.id}`)).rows.length;
    return { cycle, items, findings, assignees, corrections, replacements, canReview };
  });
}
