import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { decodeCursor, encodeCursor } from "@/server/db/cursors";
import { withWorkspace } from "@/server/db/scope";

export const activityAreas = ["asset","custody","booking","maintenance","audit","department","category","member"] as const;
export const activityFilters = z.object({ area: z.enum(activityAreas).optional(), cursor: z.string().max(400).optional() });
const cursorSchema = z.object({ time: z.iso.datetime(), id: z.uuid() });

type Entry = { id: string; actor_label: string; action: string; entity_type: string; entity_id: string;
  entity_label: string; occurred_at: Date | string; changes: Record<string,unknown> };
const fields = new Set(["before","after","holder","condition","location","category","startsAt","endsAt","dueOn","observation","status","role","active"]);

function safeDetails(changes: Record<string,unknown>) {
  return Object.entries(changes).flatMap(([key,value]) => {
    if (!fields.has(key) || value === undefined) return [];
    if (value === null || ["string","boolean","number"].includes(typeof value)) return [{ key, value: value === null ? "—" : String(value) }];
    if ((key === "before" || key === "after") && typeof value === "object" && !Array.isArray(value)) {
      return Object.entries(value as Record<string,unknown>)
        .filter(([field,entry]) => fields.has(field) && ["string","boolean","number"].includes(typeof entry))
        .map(([field,entry]) => ({ key: `${key} ${field}`, value: String(entry) }));
    }
    return [];
  });
}

export async function activityLog(actor: Actor, filters: z.infer<typeof activityFilters> = {}) {
  const cursor = decodeCursor(filters.cursor,cursorSchema);
  const broad = actor.role === "admin" || actor.role === "manager";
  const head = actor.role === "head" ? actor.departmentId : null;
  return withWorkspace(database(),actor.workspaceId,async (tx) => {
    const { rows } = await tx.execute<Entry>(sql`
      SELECT e.id,e.actor_label,e.action,e.entity_type,e.entity_id,e.entity_label,e.occurred_at,
        CASE WHEN ${broad} OR e.actor_id = ${actor.id} OR e.department_id = ${head}::uuid THEN e.changes ELSE '{}'::jsonb END AS changes
      FROM events e WHERE (${broad} OR e.actor_id = ${actor.id} OR e.department_id = ${head}::uuid OR EXISTS
        (SELECT id FROM notifications n WHERE n.event_id = e.id AND n.recipient_id = ${actor.id}))
      AND (${filters.area ?? null}::text IS NULL OR split_part(e.action,'.',1) = ${filters.area ?? null})
      ${cursor ? sql`AND (e.occurred_at < ${cursor.time} OR (e.occurred_at = ${cursor.time} AND e.id > ${cursor.id}))` : sql``}
      ORDER BY e.occurred_at DESC,e.id LIMIT 26
    `);
    const visible = rows.slice(0,25);
    const last = visible.at(-1);
    return { rows: visible.map(({ occurred_at,changes,...entry }) => ({ ...entry, time: new Date(occurred_at).toISOString(), details: safeDetails(changes) })),
      next: rows.length > 25 && last ? encodeCursor({ time: new Date(last.occurred_at).toISOString(),id: last.id }) : null };
  });
}
