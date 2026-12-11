import "server-only";
import { sql } from "drizzle-orm";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { withWorkspace } from "@/server/db/scope";

export type AuditCycle = { id: string; name: string; scope_label: string; state: "scheduled" | "open" | "closed";
  opens_on: string; closes_on: string; version: number; assigned: boolean; count: number; checked: number };
export type AuditItem = {
  id: string; asset_id: string; expected_tag: string; expected_name: string; expected_location: string; expected_holder: string | null;
  observed: "verified" | "missing" | "damaged" | null; observed_location: string | null; notes: string | null;
  version: number; asset_version: number; stale: boolean; verifier_label: string | null; attachment_id: string | null;
};
export type Finding = { id: string; item_id: string; expected_tag: string; expected_name: string; observed_location: string | null;
  expected_location: string; attachment_id: string | null; notes: string | null; version: number; kind: "missing" | "damaged" | "location";
  state: "pending" | "confirmed" | "dismissed"; reviewer_label: string | null; decision_reason: string | null };

function assignment(actor: Actor) {
  return sql`EXISTS (SELECT id FROM audit_assignees aa WHERE aa.cycle_id = c.id AND aa.member_id = ${actor.id})`;
}

function cycleProjection(actor: Actor) {
  return sql`c.id,c.name,c.scope_label,c.state,c.opens_on::text,c.closes_on::text,c.version,${assignment(actor)} AS assigned,
    (SELECT count(*)::int FROM audit_items i WHERE i.cycle_id = c.id) AS count,
    (SELECT count(*)::int FROM audit_items i WHERE i.cycle_id = c.id AND i.observed IS NOT NULL) AS checked`;
}

export async function audits(actor: Actor) {
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows: cycles } = await tx.execute<AuditCycle>(sql`
      SELECT ${cycleProjection(actor)} FROM audit_cycles c
      WHERE ${actor.role === "admin" || actor.role === "manager"} OR ${assignment(actor)}
      ORDER BY CASE c.state WHEN 'open' THEN 1 WHEN 'scheduled' THEN 2 ELSE 3 END,c.opens_on DESC,c.id LIMIT 100
    `);
    if (actor.role !== "admin") return { cycles, locations: [], members: [] };
    const { rows: locations } = await tx.execute<{ name: string }>(sql`
      SELECT DISTINCT location AS name FROM assets WHERE lifecycle IS DISTINCT FROM 'disposed' ORDER BY name
    `);
    const { rows: members } = await tx.execute<{ id: string; name: string }>(sql`
      SELECT id,display_name AS name FROM memberships WHERE active ORDER BY lower(display_name),id
    `);
    return { cycles, locations, members };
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
        i.observed_location,i.notes,i.version,i.verifier_label,i.attachment_id,a.version AS asset_version,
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
      SELECT member_id,member_label FROM audit_assignees WHERE cycle_id = ${id} ORDER BY member_label,member_id
    `);
    const { rows: corrections } = await tx.execute<{ id: string; actor_label: string; reason: string; created_at: string }>(sql`
      SELECT id,actor_label,reason,created_at::text FROM audit_corrections WHERE cycle_id = ${id} ORDER BY created_at,id
    `);
    return { cycle, items, findings, assignees, corrections };
  });
}
