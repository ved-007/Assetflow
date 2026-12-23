import "server-only";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "@/server/auth/actor";
import { localDate } from "@/server/clock";
import { assertVersion, missing, pgCode, recordEvent, runCommand, type CommandContext } from "@/server/db/commands";
import { ensureNoActiveRepair } from "@/features/maintenance/availability";
import { expireRequests, reconcileLoss } from "./loss";
import { HttpError } from "@/server/http";
import type { FieldDefinition } from "@/features/organization/schema";
import { assetForm, assetPatch, lifecycleForm, validateCustomValues } from "./schema";

type Mutation = { actor: Actor; key: string };
type AssetInput = z.infer<typeof assetForm> | z.infer<typeof assetPatch>;
const invalid = (message: string) => new HttpError(422, "INVALID_INPUT", message);
const conflict = (message: string) => new HttpError(409, "ASSET_CONFLICT", message);

export type LockedAsset = {
  id: string; tag: string; name: string; category_id: string; home_department_id: string | null;
  lifecycle: "lost" | "retired" | "disposed" | null; bookable: boolean; version: number;
  condition: string; location: string; custom_values: Record<string, string | number | boolean>; custom_definition_version: number;
  service_due_on: string | null; retire_on: string | null;
};

export async function lockAsset(context: CommandContext, id: string) {
  const { rows: [asset] } = await context.tx.execute<LockedAsset>(sql`
    SELECT id,tag,name,category_id,home_department_id,lifecycle,bookable,version,condition,location,custom_values,custom_definition_version,
      service_due_on::text,retire_on::text
    FROM assets WHERE id = ${id} FOR UPDATE
  `);
  if (!asset) missing("asset");
  return asset;
}

async function activity({ tx, now }: CommandContext, id: string) {
  const { rows: [row] } = await tx.execute<{ custody: boolean; reservations: boolean }>(sql`
    SELECT EXISTS (SELECT id FROM assignments WHERE asset_id = ${id} AND ended_at IS NULL) AS custody,
      EXISTS (SELECT id FROM bookings WHERE asset_id = ${id} AND cancelled_at IS NULL AND ends_at > ${now}) AS reservations
  `);
  return row;
}

export async function saveAsset(options: Mutation, input: AssetInput, id?: string) {
  try {
    return await runCommand({ ...options, command: "asset.save", input: { id, ...input }, roles: ["manager"] }, async (context) => {
      const { tx, actor, now } = context;
      const previous = id ? await lockAsset(context, id) : undefined;
      if (previous) {
        assertVersion("expectedVersion" in input ? input.expectedVersion : 0, previous.version);
        if (previous.lifecycle === "disposed") throw conflict("Disposed assets are locked.");
        if (previous.bookable !== input.bookable && id) {
          await ensureNoActiveRepair(tx, id);
          const current = await activity(context, id);
          if (input.bookable) await expireRequests(context, previous, "This resource now uses bookings.");
          if (current.custody || current.reservations) throw conflict("End active custody and reservations before changing management mode.");
        }
      }
      await tx.execute(sql`SELECT id FROM workspaces WHERE id = ${actor.workspaceId} FOR UPDATE`);
      const { rows: [category] } = await tx.execute<{ name: string; definitions: FieldDefinition[]; version: number }>(sql`
        SELECT name, definitions, version FROM categories WHERE id = ${input.categoryId} AND active
      `);
      if (!category) throw invalid("Choose an active category.");
      let definitionVersion = category.version;
      let values = input.fields;
      const sameFields = previous?.category_id === input.categoryId &&
        JSON.stringify(Object.entries(previous.custom_values).sort()) === JSON.stringify(Object.entries(input.fields).sort());
      if (previous && sameFields) {
        definitionVersion = previous.custom_definition_version;
        values = previous.custom_values;
      } else {
        const fields = validateCustomValues(category.definitions, input.fields);
        if (!fields.success) throw invalid(fields.error.issues[0].message);
        values = fields.data as AssetInput["fields"];
      }
      let department: string | null = null;
      if (input.departmentId) {
        const result = await tx.execute<{ name: string }>(sql`SELECT name FROM departments WHERE id = ${input.departmentId} AND active`);
        if (!result.rows.length) throw invalid("Choose an active home department.");
        department = result.rows[0].name;
      }
      let tag = previous?.tag;
      if (!tag) {
        const { rows: [counter] } = await tx.execute<{ used: number }>(sql`
          UPDATE workspaces SET next_tag = next_tag + 1, updated_at = ${now} WHERE id = ${actor.workspaceId}
          RETURNING next_tag - 1 AS used
        `);
        tag = `AF-${String(counter.used).padStart(4, "0")}`;
      }
      const { rows: [saved] } = await tx.execute<{ id: string; tag: string; version: number }>(id ? sql`
        UPDATE assets SET name = ${input.name},serial = ${input.serial},category_id = ${input.categoryId},
          home_department_id = ${input.departmentId},location = ${input.location},condition = ${input.condition},
          acquired_on = ${input.acquiredOn},bookable = ${input.bookable},cost_minor = ${input.costMinor},
          custom_values = ${JSON.stringify(values)}::jsonb,custom_definition_version = ${definitionVersion},
          service_due_on = ${input.serviceDueOn},retire_on = ${input.retireOn},version = version + 1,updated_at = ${now}
        WHERE id = ${id} RETURNING id,tag,version
      ` : sql`
        INSERT INTO assets (workspace_id,tag,name,serial,category_id,home_department_id,location,condition,
          acquired_on,bookable,cost_minor,currency,custom_values,custom_definition_version,service_due_on,retire_on,created_at,updated_at)
        VALUES (${actor.workspaceId},${tag},${input.name},${input.serial},${input.categoryId},${input.departmentId},${input.location},
          ${input.condition},${input.acquiredOn},${input.bookable},${input.costMinor},${actor.currency},${JSON.stringify(values)}::jsonb,
          ${definitionVersion},${input.serviceDueOn},${input.retireOn},${now},${now})
        RETURNING id,tag,version
      `);
      let previousCategory: string | null = null;
      let previousDepartment: string | null = null;
      if (previous) {
        previousCategory = (await tx.execute<{ name: string }>(sql`SELECT name FROM categories WHERE id = ${previous.category_id}`)).rows[0]?.name ?? null;
        if (previous.home_department_id) {
          previousDepartment = (await tx.execute<{ name: string }>(sql`SELECT name FROM departments WHERE id = ${previous.home_department_id}`)).rows[0]?.name ?? null;
        }
      }
      await recordEvent(context, { action: previous ? "asset.updated" : "asset.registered",
        entityType: "asset", entityId: saved.id, label: `${tag} · ${input.name}`, departmentId: input.departmentId,
        changes: {
          name: input.name, category: category.name, categoryId: input.categoryId, department,
          departmentId: input.departmentId, location: input.location, condition: input.condition,
          acquiredOn: input.acquiredOn, bookable: input.bookable,
          serviceDueOn: input.serviceDueOn, retireOn: input.retireOn, definitionVersion,
          ...(previous ? {
            before: {
              name: previous.name, category: previousCategory, department: previousDepartment,
              location: previous.location, condition: previous.condition, bookable: previous.bookable,
              serviceDueOn: previous.service_due_on, retireOn: previous.retire_on,
            },
            after: {
              name: input.name, category: category.name, department,
              location: input.location, condition: input.condition, bookable: input.bookable,
              serviceDueOn: input.serviceDueOn, retireOn: input.retireOn,
            },
          } : {}),
        } });
      return saved;
    });
  } catch (error) {
    if (pgCode(error) === "23505") throw conflict("An asset already uses that serial number.");
    throw error;
  }
}

export async function transitionAsset(options: Mutation, id: string, input: z.infer<typeof lifecycleForm>) {
  return runCommand({ ...options, command: "asset.transition", input: { id, ...input }, roles: ["manager"] }, async (context) => {
    const { tx, now, actor } = context;
    const asset = await lockAsset(context, id);
    assertVersion(input.expectedVersion, asset.version);
    if (asset.lifecycle === "disposed") throw conflict("This asset has already been disposed.");
    await ensureNoActiveRepair(tx, id);
    const { custody, reservations } = await activity(context, id);
    let lifecycle: LockedAsset["lifecycle"];
    if (input.action === "lose") {
      if (asset.lifecycle) throw conflict("Only an asset in service can be marked lost.");
      if (!input.evidence) throw invalid("Document the evidence for the confirmed loss.");
      lifecycle = "lost";
      await reconcileLoss(context, asset);
    } else if (input.action === "recover") {
      if (asset.lifecycle !== "lost") throw conflict("Only a lost asset can be recovered.");
      if (!input.evidence) throw invalid("Document the inspection before recovering the asset.");
      lifecycle = null;
    } else if (input.action === "retire") {
      if (asset.lifecycle || custody || reservations) throw conflict("Retire an asset after clearing its active custody and reservations.");
      await expireRequests(context, asset, "This asset was retired.");
      lifecycle = "retired";
    } else {
      if (asset.lifecycle !== "retired") throw conflict("Retire the asset before disposal.");
      if (!input.confirm || !input.date || input.date > localDate(now, actor.timezone)) throw invalid("Confirm disposal with a valid date and reason.");
      lifecycle = "disposed";
    }
    const retiredOn = input.action === "retire" ? localDate(now, actor.timezone) : asset.retire_on;
    const { rows: [saved] } = await tx.execute<{ id: string; tag: string; version: number }>(sql`
      UPDATE assets SET lifecycle = ${lifecycle}, retire_on = ${retiredOn}::date, version = version + 1, updated_at = ${now}
      WHERE id = ${id} RETURNING id,tag,version
    `);
    await recordEvent(context, { action: `asset.${input.action}`, entityType: "asset", entityId: id,
      label: `${asset.tag} · ${asset.name}`, departmentId: asset.home_department_id,
      changes: {
        before: asset.lifecycle, after: lifecycle, reason: input.reason, evidence: input.evidence, date: input.date,
        ...(input.action === "retire" ? { beforeRetireOn: asset.retire_on, retireOn: retiredOn } : {}),
      } });
    return saved;
  });
}
