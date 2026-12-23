import "server-only";
import { sql } from "drizzle-orm";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { forbidden } from "@/server/db/commands";
import { withWorkspace, type WorkspaceTransaction } from "@/server/db/scope";
import type { FieldDefinition } from "./schema";

export type DirectorySection = "departments" | "categories" | "members";
export type DirectoryRow = {
  id: string; name: string; active: boolean; version: number; parent_id?: string | null; parent?: string | null;
  head_id?: string | null; head?: string | null; definitions?: FieldDefinition[]; role?: Actor["role"];
  department_id?: string | null; department?: string | null; email?: string | null;
};

export function isDirectory(value: string): value is DirectorySection {
  return value === "departments" || value === "categories" || value === "members";
}

export async function directory(actor: Actor, section: DirectorySection, search = "", limit = 25, cursor?: { name: string; id: string }) {
  if (actor.role !== "admin") forbidden("Only Admins can open the organization directory.");
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const q = search.toLowerCase();
    const department = sql`
      SELECT d.id,d.name,d.active,d.version,d.parent_id,p.name AS parent,d.head_id,h.display_name AS head
      FROM departments d LEFT JOIN departments p ON p.id = d.parent_id
      LEFT JOIN memberships h ON h.id = d.head_id WHERE position(${q} IN lower(d.name)) > 0
    `;
    const category = sql`
      SELECT id,name,active,version,definitions FROM categories WHERE position(${q} IN lower(name)) > 0
    `;
    const member = sql`
      SELECT m.id,m.display_name AS name,m.active,m.version,m.role,m.department_id,d.name AS department,
        CASE WHEN m.user_id IS NULL THEN NULL ELSE u.email END AS email
      FROM memberships m LEFT JOIN departments d ON d.id = m.department_id
      LEFT JOIN auth_users u ON u.id = m.user_id
      WHERE position(${q} IN lower(m.display_name)) > 0 OR position(${q} IN coalesce(lower(u.email),'')) > 0
    `;
    const query = { departments: department, categories: category, members: member }[section];
    const { rows } = await tx.execute<DirectoryRow>(sql`
      SELECT * FROM (${query}) entries
      WHERE ${cursor ? sql`(lower(name),id) > (${cursor.name},${cursor.id})` : sql`true`}
      ORDER BY lower(name),id LIMIT ${limit + 1}
    `);
    const last = rows.at(limit - 1);
    return {
      rows: rows.slice(0, limit),
      next: rows.length > limit && last ? { name: last.name.toLowerCase(), id: last.id } : null,
    };
  });
}

export function catalogOptions(actor: Actor) {
  return withWorkspace(database(), actor.workspaceId, scopedCatalogOptions);
}

export async function scopedCatalogOptions(tx: WorkspaceTransaction) {
  type Choice = { id: string; name: string };
  const { rows: [options] } = await tx.execute<{
    departments: Choice[];
    categories: (Choice & { definitions: FieldDefinition[] })[];
  }>(sql`
    SELECT
      (SELECT coalesce(json_agg(d ORDER BY lower(d.name), d.id), '[]'::json)
       FROM (SELECT id, name FROM departments WHERE active) d) AS departments,
      (SELECT coalesce(json_agg(c ORDER BY lower(c.name), c.id), '[]'::json)
       FROM (SELECT id, name, definitions FROM categories WHERE active) c) AS categories
  `);
  return options;
}

export async function directoryHeads(actor: Actor) {
  if (actor.role !== "admin") forbidden();
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows } = await tx.execute<{ id: string; name: string; departmentId: string; appointed: boolean }>(sql`
      SELECT id, display_name AS name, department_id AS "departmentId",
        EXISTS (SELECT 1 FROM departments d WHERE d.head_id = memberships.id AND d.active) AS appointed
      FROM memberships WHERE active AND role = 'head' AND department_id IS NOT NULL ORDER BY lower(display_name),id
    `);
    return rows;
  });
}
