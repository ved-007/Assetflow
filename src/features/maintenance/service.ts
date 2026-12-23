import "server-only";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { lockAsset, type LockedAsset } from "@/features/assets/service";
import { notify } from "@/features/inbox/notifications";
import type { Actor } from "@/server/auth/actor";
import { localDate } from "@/server/clock";
import { assertVersion, forbidden, missing, recordEvent, runCommand, type CommandContext } from "@/server/db/commands";
import type { WorkspaceTransaction } from "@/server/db/scope";
import { HttpError } from "@/server/http";
import { ensureNoActiveRepair } from "./availability";
import { repairTransition, reportSchema, type repairStates } from "./schema";

export type RepairState = (typeof repairStates)[number];
type Mutation = { actor: Actor; key: string };
type Transition = z.infer<typeof repairTransition>;
type Report = z.infer<typeof reportSchema>;
export type RepairRow = {
  id: string; asset_id: string; reporter_id: string; reporter_label: string; description: string;
  priority: Report["priority"]; attachment_id: string | null; state: RepairState;
  approver_id: string | null; technician_id: string | null; technician_label: string | null; version: number;
  decision_reason: string | null; resolution: string | null; opened_at: string | Date;
};
export type Impact = { id: string; version: number; startsAt: string; endsAt: string; ongoing: boolean; organizerId: string };
const invalid = (message: string) => new HttpError(422, "INVALID_INPUT", message);
const conflict = (message: string) => new HttpError(409, "REPAIR_CONFLICT", message);

export async function affectedBookings(tx: WorkspaceTransaction, assetId: string, now: Date, lock = false): Promise<Impact[]> {
  const { rows } = await tx.execute<{ id: string; version: number; starts_at: string | Date; ends_at: string | Date; organizer_id: string }>(sql`
    SELECT id,version,starts_at,ends_at,organizer_id FROM bookings
    WHERE asset_id = ${assetId} AND cancelled_at IS NULL AND ends_at > ${now}
    ORDER BY id ${lock ? sql`FOR UPDATE` : sql``}
  `);
  return rows.map((row) => ({
    id: row.id, version: row.version, startsAt: new Date(row.starts_at).toISOString(), endsAt: new Date(row.ends_at).toISOString(),
    ongoing: new Date(row.starts_at) < now, organizerId: row.organizer_id,
  }));
}

export async function openRepair(context: CommandContext, asset: LockedAsset, input: Report, attachmentPurpose = "repair") {
  const { actor, tx, now } = context;
  if (asset.lifecycle) throw conflict("This asset is out of service.");
  if (input.attachmentId) {
    const { rows } = await tx.execute(sql`
      SELECT id FROM attachments WHERE id = ${input.attachmentId} AND asset_id = ${asset.id}
        AND owner_id = ${actor.id} AND state = 'clean' AND purpose = ${attachmentPurpose}
    `);
    if (!rows.length) missing("attachment");
  }
  const { rows: [repair] } = await tx.execute<{ id: string; state: RepairState; version: number }>(sql`
    INSERT INTO repairs (workspace_id,asset_id,reporter_id,reporter_label,description,priority,attachment_id,opened_at,created_at,updated_at)
    VALUES (${actor.workspaceId},${asset.id},${actor.id},${actor.name},${input.description},${input.priority},${input.attachmentId},${now},${now},${now})
    RETURNING id,state,version
  `);
  const eventId = await recordEvent(context, { action: "maintenance.reported", entityType: "asset", entityId: asset.id,
    label: `${asset.tag} · ${asset.name}`, departmentId: asset.home_department_id, changes: { repairId: repair.id, priority: input.priority } });
  const { rows: managers } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM memberships WHERE active AND role = 'manager' AND id <> ${actor.id}
  `);
  if (!managers.length) throw conflict("Ask an Admin to appoint another Asset Manager so this report can be reviewed independently.");
  await notify(tx, actor.workspaceId, now, managers.map(({ id }) => id), {
    eventId, kind: "approval", title: `${asset.tag} repair reported`, message: `${actor.name} reported an issue with ${asset.name}.`,
    href: `/maintenance?repair=${repair.id}`,
  });
  return repair;
}

export function reportRepair(options: Mutation, input: Report) {
  return runCommand({ ...options, command: "maintenance.report", input }, async (context) =>
    openRepair(context, await lockAsset(context, input.assetId), input),
  );
}

async function reconcileBookings(context: CommandContext, asset: LockedAsset, impacts: Impact[]) {
  const { tx, now, actor } = context;
  for (const booking of impacts) {
    await tx.execute(booking.ongoing ? sql`
      UPDATE bookings SET ends_at = ${now},cancellation_reason = 'maintenance_interruption',version = version + 1,
        updated_at = ${now} WHERE id = ${booking.id}
    ` : sql`
      UPDATE bookings SET cancelled_at = ${now},cancellation_reason = 'maintenance',version = version + 1,
        updated_at = ${now} WHERE id = ${booking.id}
    `);
    await tx.execute(sql`UPDATE outbox SET completed_at = ${now},updated_at = ${now}
      WHERE entity_id = ${booking.id} AND kind = 'booking.reminder' AND completed_at IS NULL`);
    const eventId = await recordEvent(context, { action: booking.ongoing ? "booking.interrupted" : "booking.cancelled_for_maintenance",
      entityType: "booking", entityId: booking.id, label: `${asset.tag} · ${asset.name}`,
      departmentId: asset.home_department_id, changes: { assetId: asset.id, previousEnd: booking.endsAt } });
    await notify(tx, actor.workspaceId, now, [booking.organizerId], {
      eventId, kind: "booking", title: `${asset.name} booking ${booking.ongoing ? "ended early" : "cancelled"}`,
      message: `Maintenance started on ${asset.tag}. No replacement booking was made.`, href: `/bookings?asset=${asset.id}`,
    });
  }
}

export function updateRepair(options: Mutation, id: string, input: Transition) {
  return runCommand({ ...options, command: "maintenance.transition", input: { id, ...input } }, async (context) => {
    const { tx, actor, now } = context;
    const { rows: [pointer] } = await tx.execute<{ asset_id: string }>(sql`SELECT asset_id FROM repairs WHERE id = ${id}`);
    if (!pointer) missing("repair");
    const asset = await lockAsset(context, pointer.asset_id);
    const { rows: [repair] } = await tx.execute<RepairRow>(sql`SELECT * FROM repairs WHERE id = ${id} FOR UPDATE`);
    if (input.action === "start" || input.action === "resolve") {
      if (repair.technician_id !== actor.id) forbidden("Only the assigned technician can start or resolve this repair.");
    } else {
      if (actor.role !== "manager") forbidden("An Asset Manager must decide or assign this repair.");
      if ((input.action === "approve" || input.action === "reject") && repair.reporter_id === actor.id) {
        forbidden("Ask a different Asset Manager to review your report.");
      }
    }
    assertVersion(input.expectedVersion, repair.version);
    let technician: { id: string; name: string } | undefined;
    let next: RepairState;
    if (input.action === "approve") {
      if (repair.state !== "pending" || asset.lifecycle) throw conflict("Only pending reports for in-service assets can be approved.");
      await ensureNoActiveRepair(tx, asset.id);
      const affected = await affectedBookings(tx, asset.id, now, true);
      const supplied = input.affected.map(({ id, version }) => `${id}:${version}`).sort().join(",");
      const current = affected.map(({ id, version }) => `${id}:${version}`).sort().join(",");
      if (supplied !== current || (affected.length > 0 && !input.confirmed)) {
        throw new HttpError(409, "REPAIR_IMPACT_CHANGED", "Review and confirm the current booking impact before approval.", {
          affected: affected.map(({ id, version, startsAt, endsAt, ongoing }) => ({ id, version, startsAt, endsAt, ongoing })),
        });
      }
      await reconcileBookings(context, asset, affected);
      next = "approved";
    } else if (input.action === "reject") {
      if (repair.state !== "pending") throw conflict("Only pending reports can be rejected.");
      next = "rejected";
    } else if (input.action === "assign") {
      if (!["approved", "assigned", "in_progress"].includes(repair.state)) throw conflict("Approve the repair before assigning a technician.");
      const { rows: [member] } = await tx.execute<{ id: string; name: string }>(sql`
        SELECT id,display_name AS name FROM memberships WHERE id = ${input.technicianId} AND active FOR SHARE
      `);
      if (!member) throw invalid("Choose an active technician.");
      technician = member;
      next = repair.state === "in_progress" ? "in_progress" : "assigned";
    } else if (input.action === "start") {
      if (repair.state !== "assigned") throw conflict("An assigned repair must be started before it can be resolved.");
      next = "in_progress";
    } else {
      if (repair.state !== "in_progress") throw conflict("Start the repair before recording its resolution.");
      if (input.nextServiceOn && input.nextServiceOn < localDate(now, actor.timezone)) throw invalid("Choose a future service date.");
      next = "resolved";
    }
    const { rows: [saved] } = await tx.execute<{ id: string; state: RepairState; version: number }>(sql`
      UPDATE repairs SET state = ${next},version = version + 1,updated_at = ${now},
        approver_id = coalesce(${input.action === "approve" || input.action === "reject" ? actor.id : null}::uuid,approver_id),
        approved_at = coalesce(${input.action === "approve" ? now : null}::timestamptz,approved_at),
        technician_id = coalesce(${technician?.id ?? null}::uuid,technician_id),
        technician_label = coalesce(${technician?.name ?? null},technician_label),
        decision_reason = coalesce(${input.action === "reject" ? input.reason : null},decision_reason),
        resolved_at = coalesce(${input.action === "resolve" ? now : null}::timestamptz,resolved_at),
        resolution = coalesce(${input.action === "resolve" ? input.resolution : null},resolution),
        resolved_condition = coalesce(${input.action === "resolve" ? input.condition : null},resolved_condition),
        next_service_on = coalesce(${input.action === "resolve" ? input.nextServiceOn : null}::date,next_service_on)
      WHERE id = ${id} RETURNING id,state,version
    `);
    if (input.action === "resolve" || input.action === "approve") {
      await tx.execute(sql`UPDATE assets SET condition = coalesce(${input.action === "resolve" ? input.condition : null},condition),
        service_due_on = coalesce(${input.action === "resolve" ? input.nextServiceOn : null}::date,service_due_on),
        version = version + 1,updated_at = ${now} WHERE id = ${asset.id}`);
    }
    const eventId = await recordEvent(context, { action: technician && repair.technician_id ? "maintenance.reassigned" : `maintenance.${next}`, entityType: "asset", entityId: asset.id,
      label: `${asset.tag} · ${asset.name}`, departmentId: asset.home_department_id,
      changes: { repairId: id, before: repair.state, after: saved.state, previousTechnician: repair.technician_label, technician: technician?.name,
        reason: input.action === "reject" ? input.reason : undefined } });
    await notify(tx, actor.workspaceId, now, [repair.reporter_id, technician?.id, technician && repair.technician_id], {
      eventId, kind: "info", title: `${asset.tag} repair ${next.replaceAll("_"," ")}`,
      message: input.action === "reject" ? input.reason : `${asset.name} · ${next.replaceAll("_"," ")}`, href: `/maintenance?repair=${id}`,
    });
    return saved;
  });
}
