import "server-only";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "@/server/auth/actor";
import { assertVersion, missing, pgCode, recordEvent, runCommand, type CommandContext } from "@/server/db/commands";
import { HttpError } from "@/server/http";
import { categoryForm, categoryPatch, departmentForm, departmentPatch, memberCreate, memberForm } from "./schema";

const conflict = (message: string) => new HttpError(409, "DIRECTORY_CONFLICT", message);
const invalid = (message: string) => new HttpError(422, "INVALID_INPUT", message);

async function lockDirectory({ tx, actor }: CommandContext) {
  await tx.execute(sql`SELECT id FROM workspaces WHERE id = ${actor.workspaceId} FOR UPDATE`);
}

async function activeDepartment({ tx }: CommandContext, id: string | null) {
  if (!id) return;
  const result = await tx.execute(sql`SELECT id FROM departments WHERE id = ${id} AND active`);
  if (!result.rows.length) throw invalid("Choose an active department.");
}

type DepartmentInput = z.infer<typeof departmentForm> | z.infer<typeof departmentPatch>;
type CategoryInput = z.infer<typeof categoryForm> | z.infer<typeof categoryPatch>;
type MutationOptions = { actor: Actor; key: string };

export async function saveDepartment(options: MutationOptions, input: DepartmentInput, id?: string) {
  try {
    return await runCommand({ ...options, command: "department.save", input: { id, ...input }, roles: ["admin"] }, async (context) => {
      const { tx, actor, now } = context;
      await lockDirectory(context);
      if (id) {
        const { rows: [previous] } = await tx.execute<{ version: number }>(sql`SELECT version FROM departments WHERE id = ${id}`);
        if (!previous) missing("department");
        assertVersion("expectedVersion" in input ? input.expectedVersion : 0, previous.version);
      }
      await activeDepartment(context, input.parentId);
      if (input.parentId && id) {
        const { rows } = await tx.execute(sql`
          WITH RECURSIVE parents AS (
            SELECT id, parent_id FROM departments WHERE id = ${input.parentId}
            UNION
            SELECT d.id, d.parent_id FROM departments d JOIN parents p ON p.parent_id = d.id
          ) SELECT id FROM parents WHERE id = ${id}
        `);
        if (rows.length) throw conflict("A department cannot be its own ancestor.");
      }
      if (input.headId) {
        if (!id || !input.active) throw invalid("Save the active department before appointing its head.");
        const { rows } = await tx.execute(sql`
          SELECT id FROM memberships WHERE id = ${input.headId} AND department_id = ${id} AND active AND role = 'head'
        `);
        if (!rows.length) throw invalid("Choose an active Department Head in this department.");
      }
      if (id && !input.active) {
        const { rows } = await tx.execute(sql`
          SELECT exists (SELECT id FROM departments WHERE parent_id = ${id} AND active)
            OR exists (SELECT id FROM memberships WHERE department_id = ${id} AND active)
            OR exists (SELECT id FROM assets WHERE home_department_id = ${id} AND lifecycle IS DISTINCT FROM 'disposed')
            OR exists (SELECT id FROM assignments WHERE holder_department_id = ${id} AND ended_at IS NULL)
            OR exists (SELECT id FROM bookings WHERE department_id = ${id} AND cancelled_at IS NULL AND ends_at > ${now}) AS in_use
        `);
        if (rows[0].in_use) throw conflict("Reassign the active people, assets, bookings or child departments first.");
      }
      const { rows: [saved] } = await tx.execute<{ id: string; version: number }>(id ? sql`
        UPDATE departments SET name = ${input.name}, parent_id = ${input.parentId}, head_id = ${input.headId},
          active = ${input.active}, version = version + 1, updated_at = ${now} WHERE id = ${id} RETURNING id, version
      ` : sql`
        INSERT INTO departments (workspace_id,name,parent_id,active,created_at,updated_at)
        VALUES (${actor.workspaceId},${input.name},${input.parentId},${input.active},${now},${now}) RETURNING id, version
      `);
      await recordEvent(context, { action: id ? "department.updated" : "department.created", entityType: "department",
        entityId: saved.id, label: input.name, departmentId: saved.id, changes: { active: input.active } });
      return saved;
    });
  } catch (error) {
    if (pgCode(error) === "23505") throw conflict("A department already uses that name.");
    throw error;
  }
}

export async function saveCategory(options: MutationOptions, input: CategoryInput, id?: string) {
  try {
    return await runCommand({ ...options, command: "category.save", input: { id, ...input }, roles: ["admin"] }, async (context) => {
      const { tx, actor, now } = context;
      await lockDirectory(context);
      if (id) {
        const { rows: [previous] } = await tx.execute<{ version: number }>(sql`SELECT version FROM categories WHERE id = ${id}`);
        if (!previous) missing("category");
        assertVersion("expectedVersion" in input ? input.expectedVersion : 0, previous.version);
        if (!input.active) {
          const { rows } = await tx.execute(sql`
            SELECT id FROM assets WHERE category_id = ${id} AND lifecycle IS DISTINCT FROM 'disposed' LIMIT 1
          `);
          if (rows.length) throw conflict("Reassign assets in this category before deactivating it.");
        }
      }
      const definitions = JSON.stringify(input.definitions);
      const { rows: [saved] } = await tx.execute<{ id: string; version: number }>(id ? sql`
        UPDATE categories SET name = ${input.name}, definitions = ${definitions}::jsonb, active = ${input.active},
          version = version + 1, updated_at = ${now} WHERE id = ${id} RETURNING id, version
      ` : sql`
        INSERT INTO categories (workspace_id, name, definitions, active, created_at, updated_at)
        VALUES (${actor.workspaceId}, ${input.name}, ${definitions}::jsonb, ${input.active}, ${now}, ${now}) RETURNING id, version
      `);
      await recordEvent(context, { action: id ? "category.updated" : "category.created", entityType: "category",
        entityId: saved.id, label: input.name, changes: { active: input.active, definitionVersion: saved.version } });
      return saved;
    });
  } catch (error) {
    if (pgCode(error) === "23505") throw conflict("A category already uses that name.");
    throw error;
  }
}

export async function enrollMember(options: MutationOptions, input: z.infer<typeof memberCreate>) {
  return runCommand({ ...options, command: "member.enroll", input, roles: ["admin"] }, async (context) => {
    const { tx, actor, now } = context;
    await lockDirectory(context);
    await activeDepartment(context, input.departmentId);
    const { rows: [user] } = await tx.execute<{ id: string; name: string }>(sql`
      SELECT id, name FROM auth_users WHERE email = ${input.email.toLowerCase()} AND "emailVerified"
    `);
    if (!user) throw invalid("Ask the person to verify their account before adding it.");
    const { rows: [saved] } = await tx.execute<{ id: string; version: number }>(sql`
      INSERT INTO memberships (workspace_id,user_id,display_name,department_id,role,created_at,updated_at)
      VALUES (${actor.workspaceId},${user.id},${user.name},${input.departmentId},'employee',${now},${now})
      ON CONFLICT (workspace_id,user_id) DO NOTHING RETURNING id, version
    `);
    if (!saved) throw conflict("This account is already in the directory.");
    await recordEvent(context, { action: "member.added", entityType: "member", entityId: saved.id, label: user.name,
      departmentId: input.departmentId, changes: { role: "employee" } });
    return saved;
  });
}

export async function updateMember(options: MutationOptions, id: string, input: z.infer<typeof memberForm>) {
  return runCommand({ ...options, command: "member.update", input: { id, ...input }, roles: ["admin"] }, async (context) => {
    const { tx, now } = context;
    await lockDirectory(context);
    const { rows: [previous] } = await tx.execute<{
      version: number; role: Actor["role"]; active: boolean; user_id: string | null; department_id: string | null;
    }>(sql`SELECT version,role,active,user_id,department_id FROM memberships WHERE id = ${id} FOR UPDATE`);
    if (!previous) missing("member");
    assertVersion(input.expectedVersion, previous.version);
    await activeDepartment(context, input.departmentId);
    if (previous.role !== input.role && !input.confirmRoleChange) throw invalid("Confirm the new permissions before saving this role change.");
    if (previous.role === "admin" && previous.active && (input.role !== "admin" || !input.active)) {
      const { rows } = await tx.execute(sql`SELECT id FROM memberships WHERE id <> ${id} AND active AND role = 'admin' LIMIT 1`);
      if (!rows.length) throw conflict("Keep at least one active Admin in the workspace.");
    }
    if (!input.active || input.role !== "head" || input.departmentId !== previous.department_id) {
      const { rows } = await tx.execute(sql`SELECT id FROM departments WHERE head_id = ${id} LIMIT 1`);
      if (rows.length) throw conflict("Appoint a new department head before changing this member’s responsibility.");
    }
    if (!input.active) {
      const { rows } = await tx.execute(sql`
        SELECT EXISTS(SELECT id FROM assignments WHERE holder_member_id = ${id} AND ended_at IS NULL)
          OR EXISTS(SELECT id FROM bookings WHERE organizer_id = ${id} AND cancelled_at IS NULL AND ends_at > ${now})
          OR EXISTS(SELECT id FROM repairs WHERE technician_id = ${id} AND state IN ('assigned','in_progress'))
          OR EXISTS(SELECT aa.id FROM audit_assignees aa JOIN audit_cycles c ON c.id = aa.cycle_id
            WHERE aa.member_id = ${id} AND c.state <> 'closed') AS in_use
      `);
      if (rows[0].in_use) throw conflict("Reassign this member’s active custody or bookings before deactivating them.");
    }
    const { rows: [saved] } = await tx.execute<{ id: string; version: number }>(sql`
      UPDATE memberships SET display_name = ${input.displayName}, department_id = ${input.departmentId}, role = ${input.role},
        active = ${input.active}, version = version + 1, updated_at = ${now}
      WHERE id = ${id} RETURNING id,version
    `);
    if (!input.active && previous.user_id) {
      await tx.execute(sql`DELETE FROM auth_sessions WHERE "userId" = ${previous.user_id}`);
    }
    await recordEvent(context, { action: previous.role === input.role ? "member.updated" : "member.role_changed", entityType: "member",
      entityId: id, label: input.displayName, departmentId: input.departmentId,
      changes: { before: { role: previous.role, active: previous.active }, after: { role: input.role, active: input.active } } });
    return saved;
  });
}
