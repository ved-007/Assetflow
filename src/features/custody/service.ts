import "server-only";
import { liveDepartment } from "@/features/custody/department";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { lockAsset, type LockedAsset } from "@/features/assets/service";
import { ensureNoActiveRepair } from "@/features/maintenance/availability";
import { notify } from "@/features/inbox/notifications";
import type { Actor } from "@/server/auth/actor";
import { localDate } from "@/server/clock";
import { assertVersion, forbidden, missing, pgCode, recordEvent, runCommand, type CommandContext } from "@/server/db/commands";
import { HttpError } from "@/server/http";
import { allocationSchema, decisionSchema, requestSchema } from "./schema";

type Mutation = { actor: Actor; key: string };
type RequestInput = z.infer<typeof requestSchema>;
type RecipientInput = Pick<RequestInput, "targetMemberId" | "targetDepartmentId">;
type Assignment = {
  id: string; holder_member_id: string | null; holder_department_id: string | null; snapshot_holder: string;
  snapshot_department: string | null; snapshot_department_id: string | null; starts_at: Date | string;
};
type Recipient = { memberId: string | null; departmentId: string | null; snapshotDepartmentId: string | null; label: string; department: string | null };
export type CustodyRequest = {
  id: string; asset_id: string; source_assignment_id: string | null; source_label: string | null;
  requester_id: string; requester_label: string; target_member_id: string | null; target_department_id: string | null;
  target_label: string | null; target_department_label: string | null; type: RequestInput["type"];
  state: "requested" | "approved" | "rejected" | "stale"; expected_return_on: string | null; reason: string;
  review_department_id: string | null; decision_reason: string | null; version: number;
};

const conflict = (message: string) => new HttpError(409, "CUSTODY_CONFLICT", message);
const stale = () => new HttpError(409, "STALE_ASSIGNMENT", "The holder changed. Review the latest assignment.");
const invalid = (message: string) => new HttpError(422, "INVALID_INPUT", message);

function ensureEligible(asset: LockedAsset, dueOn: string | null, { actor, now }: CommandContext) {
  if (asset.bookable || asset.lifecycle) throw conflict("This asset is unavailable for custody changes.");
  if (dueOn && dueOn < localDate(now, actor.timezone)) throw invalid("Choose a return date today or later.");
}

async function currentAssignment(context: CommandContext, assetId: string) {
  const { rows: [row] } = await context.tx.execute<Assignment>(sql`
    SELECT id,holder_member_id,holder_department_id,snapshot_holder,snapshot_department,${liveDepartment} AS snapshot_department_id,starts_at
    FROM assignments x WHERE asset_id = ${assetId} AND ended_at IS NULL FOR UPDATE
  `);
  return row ?? null;
}

async function recipient(context: CommandContext, target: RecipientInput): Promise<Recipient> {
  const { tx } = context;
  if (target.targetMemberId) {
    const { rows: [row] } = await tx.execute<{ id: string; label: string; department_id: string | null; department: string | null }>(sql`
      SELECT m.id,m.display_name AS label,d.id AS department_id,d.name AS department FROM memberships m
      LEFT JOIN departments d ON d.id = m.department_id AND d.active WHERE m.id = ${target.targetMemberId} AND m.active
    `);
    if (!row) throw invalid("Choose an active recipient.");
    return { memberId: row.id, departmentId: null, snapshotDepartmentId: row.department_id, label: row.label, department: row.department };
  }
  const { rows: [row] } = await tx.execute<{ id: string; name: string }>(sql`
    SELECT id,name FROM departments WHERE id = ${target.targetDepartmentId} AND active
  `);
  if (!row) throw invalid("Choose an active recipient department.");
  return { memberId: null, departmentId: row.id, snapshotDepartmentId: row.id, label: row.name, department: row.name };
}

function canRequestFor(actor: Actor, target: Recipient, isHolder = false) {
  if (actor.role === "manager" || target.memberId === actor.id) return true;
  if (actor.role === "head" && actor.departmentId !== null && target.snapshotDepartmentId === actor.departmentId) return true;
  return isHolder && target.memberId !== null && actor.departmentId !== null && target.snapshotDepartmentId === actor.departmentId;
}

async function departmentContact(context: CommandContext, id: string | null | undefined) {
  if (!id) return null;
  const { rows: [row] } = await context.tx.execute<{ head_id: string | null }>(sql`
    SELECT head_id FROM departments WHERE id = ${id} AND active
  `);
  return row?.head_id ?? null;
}

async function eligibleReviewers(context: CommandContext, request: Pick<CustodyRequest, "requester_id" | "target_member_id" | "review_department_id" | "target_department_id">) {
  const beneficiaryHead = await departmentContact(context, request.target_department_id);
  const { rows } = await context.tx.execute<{ id: string }>(sql`
    SELECT m.id FROM memberships m
    LEFT JOIN departments d ON d.id = m.department_id AND d.active
    WHERE m.active AND m.id <> ${request.requester_id}
      AND m.id IS DISTINCT FROM ${request.target_member_id}::uuid
      AND m.id IS DISTINCT FROM ${beneficiaryHead}::uuid
      AND (m.role = 'manager' OR (m.role = 'head' AND d.head_id = m.id AND d.id = ${request.review_department_id}::uuid))
    ORDER BY m.id
  `);
  return rows.map(({ id }) => id);
}

async function newAssignment(context: CommandContext, asset: LockedAsset, target: Recipient, dueOn: string | null, reason: string) {
  const { tx, now, actor } = context;
  const { rows: [created] } = await tx.execute<{ id: string }>(sql`
    INSERT INTO assignments (workspace_id,asset_id,holder_member_id,holder_department_id,snapshot_department_id,
      snapshot_holder,snapshot_department,starts_at,due_on,condition,notes,created_at,updated_at)
    VALUES (${actor.workspaceId},${asset.id},${target.memberId},${target.departmentId},${target.snapshotDepartmentId},
      ${target.label},${target.department},${now},${dueOn},${asset.condition},${reason},${now},${now}) RETURNING id
  `);
  return created.id;
}

export async function allocate(options: Mutation, input: z.infer<typeof allocationSchema>) {
  return runCommand({ ...options, command: "custody.allocate", input, roles: ["manager"] }, async (context) => {
    const { tx, actor, now } = context;
    const asset = await lockAsset(context, input.assetId);
    assertVersion(input.expectedVersion, asset.version);
    ensureEligible(asset, input.dueOn, context);
    await ensureNoActiveRepair(tx, asset.id);
    if (await currentAssignment(context, asset.id)) throw conflict("This asset already has a holder. Request a transfer instead.");
    const target = await recipient(context, input);
    if (target.memberId === actor.id || await departmentContact(context, target.departmentId) === actor.id) {
      forbidden("Ask another eligible Asset Manager to approve your allocation.");
    }
    const id = await newAssignment(context, asset, target, input.dueOn, input.reason);
    await tx.execute(sql`UPDATE assets SET version = version + 1,updated_at = ${now} WHERE id = ${asset.id}`);
    await tx.execute(sql`
      UPDATE custody_requests SET state = 'stale',version = version + 1,updated_at = ${now}
      WHERE asset_id = ${asset.id} AND state = 'requested' AND source_assignment_id IS NULL
    `);
    const eventId = await recordEvent(context, { action: "custody.allocated", entityType: "asset", entityId: asset.id, label: `${asset.tag} · ${asset.name}`,
      departmentId: target.snapshotDepartmentId, changes: { holder: target.label, dueOn: input.dueOn } });
    await notify(tx, actor.workspaceId, now, [target.memberId, await departmentContact(context, target.departmentId)], {
      eventId, kind: "info", title: `${asset.tag} assigned`, message: `${asset.name} was assigned to ${target.label}.`, href: `/assets/${asset.id}?view=custody`,
    });
    return { id, assetId: asset.id, state: "approved", version: asset.version + 1 };
  });
}

export async function requestCustody(options: Mutation, input: RequestInput) {
  try {
    return await runCommand({ ...options, command: "custody.request", input }, async (context) => {
      const { tx, actor, now } = context;
      const asset = await lockAsset(context, input.assetId);
      assertVersion(input.expectedVersion, asset.version);
      ensureEligible(asset, input.dueOn, context);
    await ensureNoActiveRepair(tx, asset.id);
      const source = await currentAssignment(context, asset.id);
      if ((source?.id ?? null) !== input.sourceAssignmentId) throw stale();
      const isHolder = Boolean(source && (source.holder_member_id === actor.id ||
        await departmentContact(context, source.holder_department_id) === actor.id));
      if (input.type === "return" && !isHolder) forbidden("Only the current holder can request a return.");
      const target = input.type === "return" ? null : await recipient(context, input);
      if (target && !canRequestFor(actor, target, input.type === "transfer" && isHolder)) {
        forbidden("You can request equipment for yourself or an authorized recipient in your department.");
      }
      if (target && source && ((target.memberId && target.memberId === source.holder_member_id) ||
        (target.departmentId && target.departmentId === source.holder_department_id))) throw invalid("Choose a different holder for this transfer.");
      const reviewDepartment = target?.snapshotDepartmentId && target.snapshotDepartmentId === asset.home_department_id &&
        (input.type !== "transfer" || source?.snapshot_department_id === target.snapshotDepartmentId) ? target.snapshotDepartmentId : null;
      const reviewerOptions = { requester_id: actor.id, target_member_id: target?.memberId ?? null, target_department_id: target?.departmentId ?? null, review_department_id: reviewDepartment };
      const possible = await eligibleReviewers(context, reviewerOptions);
      const { rows: [created] } = await tx.execute<{ id: string; state: string; version: number }>(sql`
        INSERT INTO custody_requests (workspace_id,asset_id,source_assignment_id,source_label,requester_id,requester_label,
          target_member_id,target_department_id,target_label,target_department_label,type,expected_return_on,reason,review_department_id,created_at,updated_at)
        VALUES (${actor.workspaceId},${asset.id},${source?.id ?? null},${source?.snapshot_holder ?? null},${actor.id},${actor.name},
          ${target?.memberId ?? null},${target?.departmentId ?? null},${target?.label ?? null},${target?.department ?? null},
          ${input.type},${input.dueOn},${input.reason},${reviewDepartment},${now},${now}) RETURNING id,state,version
      `);
      const eventId = await recordEvent(context, { action: `custody.${input.type}_requested`, entityType: "asset", entityId: asset.id, label: `${asset.tag} · ${asset.name}`,
        departmentId: reviewDepartment ?? asset.home_department_id, changes: { requestId: created.id, previousHolder: source?.snapshot_holder, target: target?.label } });
      await notify(tx, actor.workspaceId, now, possible, { eventId, kind: "approval", title: `${asset.tag} ${input.type} requested`,
        message: `${actor.name} requested ${input.type === "allocation" ? "an allocation" : `a ${input.type}`} for ${asset.name}.`, href: `/custody?request=${created.id}` });
      return { ...created, staffingWarning: possible.length === 0 };
    });
  } catch (error) {
    if (pgCode(error) === "23505") throw conflict("You already have a matching pending request.");
    throw error;
  }
}

export async function decideCustody(options: Mutation, id: string, input: z.infer<typeof decisionSchema>) {
  return runCommand({ ...options, command: "custody.decide", input: { id, ...input }, roles: ["manager","head"] }, async (context) => {
    const { tx, actor, now } = context;
    const { rows: [pointer] } = await tx.execute<{ asset_id: string }>(sql`SELECT asset_id FROM custody_requests WHERE id = ${id}`);
    if (!pointer) missing("custody request");
    const asset = await lockAsset(context, pointer.asset_id);
    const open = await currentAssignment(context, asset.id);
    const { rows: [request] } = await tx.execute<CustodyRequest>(sql`SELECT *, expected_return_on::text FROM custody_requests WHERE id = ${id} FOR UPDATE`);
    if (!(await eligibleReviewers(context, request)).includes(actor.id)) forbidden("An independent reviewer with the right department scope must decide this request.");
    if (request.state === "stale") throw stale();
    assertVersion(input.expectedVersion, request.version);
    if (request.state !== "requested") throw conflict("This request was already decided.");
    if ((open?.id ?? null) !== request.source_assignment_id) throw stale();
    const state = input.decision === "approve" ? "approved" : "rejected";
    let target: Recipient | null = null;
    if (state === "approved") {
      ensureEligible(asset, request.expected_return_on, context);
      await ensureNoActiveRepair(tx, asset.id);
      if (request.type === "return" && (!input.condition || !input.notes)) throw invalid("Record the check-in condition and notes.");
      if (request.type !== "return") {
        target = await recipient(context, { targetMemberId: request.target_member_id, targetDepartmentId: request.target_department_id });
        if (actor.role === "head" && (!actor.departmentId || target.snapshotDepartmentId !== actor.departmentId ||
          asset.home_department_id !== actor.departmentId || (open && open.snapshot_department_id !== actor.departmentId))) {
          forbidden("A Department Head can only approve custody entirely within their assigned department.");
        }
      }
      if (open) {
        if (new Date(open.starts_at).getTime() >= now.getTime()) throw conflict("Wait for the current assignment to settle and try again.");
        await tx.execute(sql`
          UPDATE assignments SET ended_at = ${now},end_reason = ${request.type},return_condition = ${input.condition},
            return_notes = ${input.notes},version = version + 1,updated_at = ${now} WHERE id = ${open.id}
        `);
      }
      if (target) await newAssignment(context, asset, target, request.expected_return_on, request.reason);
      await tx.execute(sql`UPDATE assets SET version = version + 1,condition = coalesce(${request.type === "return" ? input.condition : null},condition),
        updated_at = ${now} WHERE id = ${asset.id}`);
      await tx.execute(sql`
        UPDATE custody_requests SET state = 'stale',version = version + 1,updated_at = ${now}
        WHERE asset_id = ${asset.id} AND source_assignment_id IS NOT DISTINCT FROM ${request.source_assignment_id}::uuid AND state = 'requested' AND id <> ${id}
      `);
    }
    const { rows: [saved] } = await tx.execute<{ id: string; state: string; version: number }>(sql`
      UPDATE custody_requests SET state = ${state},reviewer_id = ${actor.id},decision_reason = ${input.reason},
        decided_at = ${now},updated_at = ${now},version = version + 1 WHERE id = ${id} RETURNING id,state,version
    `);
    const eventId = await recordEvent(context, { action: `custody.${request.type}_${state}`, entityType: "asset", entityId: asset.id,
      label: `${asset.tag} · ${asset.name}`, departmentId: request.review_department_id ?? asset.home_department_id,
      changes: { requestId: id, before: open?.snapshot_holder ?? null, after: state === "approved" ? target?.label ?? null : open?.snapshot_holder ?? null,
        condition: input.condition, reason: input.reason } });
    await notify(tx, actor.workspaceId, now, [request.requester_id, request.target_member_id, open?.holder_member_id,
      await departmentContact(context, request.target_department_id), await departmentContact(context, open?.holder_department_id)], {
      eventId, kind: "info", title: `${asset.tag} ${request.type} ${state}`, message: input.reason ?? `${asset.name} · ${request.type} ${state} by ${actor.name}.`,
      href: `/custody?request=${id}`,
    });
    return { ...saved, offerRepair: state === "approved" && request.type === "return" && input.condition === "damaged" };
  });
}
