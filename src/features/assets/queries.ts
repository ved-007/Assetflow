import "server-only";
import { liveDepartment } from "@/features/custody/department";
import { sql } from "drizzle-orm";
import type { Actor } from "@/server/auth/actor";
import { systemClock, type Clock } from "@/server/clock";
import { database } from "@/server/db/client";
import { decodeCursor, encodeCursor } from "@/server/db/cursors";
import { withWorkspace, type WorkspaceTransaction } from "@/server/db/scope";
import { scopedCatalogOptions } from "@/features/organization/queries";
import type { FieldDefinition } from "@/features/organization/schema";
import { orderCursor, type AssetFilters } from "./schema";
import { activeRepair } from "@/features/maintenance/availability";
import { visibleState, type AssetState } from "./status";

export type AssetListRow = {
  id: string; tag: string; name: string; category: string; department: string | null;
  location: string; condition: string; status: AssetState; holder: string | null; next_booking: string | null;
  bookable: boolean; current_holder: boolean;
};
export type AssetDetail = AssetListRow & {
  category_id: string; home_department_id: string | null; serial: string | null; version: number; bookable: boolean;
  acquired_on: string; cost_minor: string | null; currency: string; service_due_on: string | null; retire_on: string | null;
  custom_values: Record<string, string | number | boolean>; custom_definition_version: number; created_at: string; current_holder: boolean; department_scope: boolean; field_definitions: FieldDefinition[];
};
export type AssetEvent = { id: string; action: string; actor_label: string; occurred_at: string; changes: Record<string, unknown> };
export type AssetFile = { id: string; filename: string; mime: string; size_bytes: number };

function source(actor: Actor, now: Date) {
  const managerView = actor.role === "admin" || actor.role === "manager";
  const headScope = actor.role === "head" && actor.departmentId ? sql`
    (a.home_department_id = ${actor.departmentId} OR ${liveDepartment} = ${actor.departmentId})
  ` : sql`false`;
  const contextualHolder = sql`(${managerView} OR ${headScope} OR x.holder_member_id = ${actor.id})`;
  const summary = sql`
    a.id,a.tag,a.name,c.name AS category,d.name AS department,a.location,a.condition,a.bookable,
    coalesce(x.holder_member_id = ${actor.id}, false) AS current_holder,
    CASE WHEN ${contextualHolder} THEN x.snapshot_holder ELSE NULL END AS holder,
    ${visibleState(now, activeRepair(sql`a.id`))} AS status,
    (
      SELECT min(b.starts_at)::text FROM bookings b WHERE b.workspace_id = a.workspace_id AND b.asset_id = a.id
      AND b.cancelled_at IS NULL AND b.starts_at > ${now}
    ) AS next_booking
  `;
  const joins = sql`
    FROM assets a JOIN categories c ON c.workspace_id = a.workspace_id AND c.id = a.category_id
    LEFT JOIN departments d ON d.workspace_id = a.workspace_id AND d.id = a.home_department_id
    LEFT JOIN assignments x ON x.workspace_id = a.workspace_id AND x.asset_id = a.id AND x.ended_at IS NULL
  `;
  const allowed = sql`(${managerView} OR ${headScope} OR x.holder_member_id = ${actor.id} OR a.lifecycle IS NULL)`;
  return { summary, joins, allowed, headScope, managerView };
}

export async function listAssets(actor: Actor, filters: AssetFilters, clock: Clock = systemClock) {
  return withWorkspace(database(), actor.workspaceId, (tx) => scopedList(tx, actor, filters, clock));
}

export function assetRegisterData(actor: Actor, filters: AssetFilters, clock: Clock = systemClock) {
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const result = await scopedList(tx, actor, filters, clock);
    const options = await scopedCatalogOptions(tx);
    return { result, options };
  });
}

async function scopedList(tx: WorkspaceTransaction, actor: Actor, filters: AssetFilters, clock: Clock) {
  const now = clock.now();
  const cursor = decodeCursor(filters.cursor, orderCursor);
  const { summary, joins, allowed } = source(actor, now);
  const search = filters.q?.toLowerCase() ?? "";
  const sort = filters.sort === "name" ? sql`lower(name)` : sql`tag`;
  const { rows } = await tx.execute<AssetListRow & { sort_key: string }>(sql`
    WITH scoped_assets AS (
      SELECT ${summary} ${joins}
      WHERE ${allowed}
        AND (${!search} OR position(${search} IN lower(a.tag)) > 0 OR position(${search} IN lower(a.name)) > 0
          OR position(${search} IN coalesce(lower(a.serial),'')) > 0)
        AND (${filters.category ?? null}::uuid IS NULL OR a.category_id = ${filters.category ?? null})
        AND (${filters.department ?? null}::uuid IS NULL OR a.home_department_id = ${filters.department ?? null}
          OR ${liveDepartment} = ${filters.department ?? null})
        AND (${!filters.location} OR position(lower(${filters.location ?? ""}) IN lower(a.location)) > 0)
    )
    SELECT *, ${sort} AS sort_key FROM scoped_assets
    WHERE (${filters.status ?? null}::text IS NULL OR status = ${filters.status ?? null})
      AND ${cursor ? sql`(${sort},id) > (${cursor.label},${cursor.id})` : sql`true`}
    ORDER BY ${sort},id LIMIT ${filters.limit + 1}
  `);
  const last = rows.at(filters.limit - 1);
  return { rows: rows.slice(0, filters.limit), next: last && rows.length > filters.limit ? encodeCursor({ label: last.sort_key, id: last.id }) : null,
    refreshedAt: now.toISOString() };
}

export async function scopedAsset(tx: WorkspaceTransaction, actor: Actor, id: string, now: Date) {
  const { summary, joins, allowed, headScope, managerView } = source(actor, now);
  const { rows: [asset] } = await tx.execute<AssetDetail>(sql`
    SELECT ${summary},a.category_id,a.home_department_id,a.serial,a.version,a.bookable,
      a.acquired_on::text,a.currency,a.service_due_on::text,a.retire_on::text,
      CASE WHEN ${managerView} THEN a.cost_minor::text ELSE NULL END AS cost_minor,
      CASE WHEN ${managerView} THEN a.custom_values ELSE '{}'::jsonb END AS custom_values,
      coalesce((SELECT fields FROM category_definitions h WHERE h.workspace_id = a.workspace_id AND h.category_id = a.category_id AND h.version = a.custom_definition_version), '[]'::jsonb) AS field_definitions,
      a.custom_definition_version,a.created_at::text,coalesce(x.holder_member_id = ${actor.id}, false) AS current_holder,coalesce(${headScope}, false) AS department_scope
    ${joins} WHERE a.id = ${id} AND ${allowed}
  `);
  return asset ?? null;
}

export async function getAsset(actor: Actor, id: string, clock: Clock = systemClock) {
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const asset = await scopedAsset(tx, actor, id, clock.now());
    if (!asset) return null;
    const filesAllowed = actor.role === "manager" || actor.role === "admin" || asset.current_holder;
    const historyAllowed = actor.role === "manager" || actor.role === "admin" || asset.department_scope;
    const { rows: history } = await tx.execute<AssetEvent>(sql`
      SELECT id,action,CASE WHEN ${historyAllowed} THEN actor_label ELSE 'AssetFlow' END AS actor_label,occurred_at::text,
        CASE WHEN ${historyAllowed} THEN changes ELSE '{}'::jsonb END AS changes
      FROM events WHERE entity_type = 'asset' AND entity_id = ${id}
        AND (${historyAllowed} OR action = 'asset.registered')
      ORDER BY occurred_at DESC,id DESC LIMIT 50
    `);
    const { rows: files } = await tx.execute<AssetFile>(sql`
      SELECT id,filename,mime,size_bytes FROM attachments WHERE asset_id = ${id} AND state = 'clean' AND purpose = 'asset' AND ${filesAllowed}
      ORDER BY created_at,id
    `);
    return { asset, history, files };
  });
}
