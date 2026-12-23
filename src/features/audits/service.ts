import "server-only";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { lockAsset, type LockedAsset } from "@/features/assets/service";
import { reconcileLoss } from "@/features/assets/loss";
import { notify } from "@/features/inbox/notifications";
import { openRepair } from "@/features/maintenance/service";
import type { Actor } from "@/server/auth/actor";
import { localDate } from "@/server/clock";
import { assertVersion, forbidden, missing, recordEvent, runCommand } from "@/server/db/commands";
import type { WorkspaceTransaction } from "@/server/db/scope";
import { HttpError } from "@/server/http";
import { replaceSchema, correctionSchema, cycleSchema, findingSchema, observationSchema } from "./schema";

type Mutation = { actor: Actor; key: string };
type Cycle = { id: string; name: string; state: "scheduled" | "open" | "closed"; version: number; opens_on: string;
  department_id: string | null; location: string | null; created_by: string };
type Item = { id: string; asset_id: string; expected_location: string; verifier_id: string | null;
  observed: string | null; observed_location: string | null; observed_asset_version: number | null; version: number;
  notes: string | null };
const invalid = (message: string) => new HttpError(422, "INVALID_INPUT", message);
const conflict = (message: string) => new HttpError(409, "AUDIT_CONFLICT", message);

async function lockCycle(tx: WorkspaceTransaction, id: string) {
  const { rows: [cycle] } = await tx.execute<Cycle>(sql`
    SELECT id,name,state,version,opens_on::text,department_id,location,created_by FROM audit_cycles WHERE id = ${id} FOR UPDATE
  `);
  if (!cycle) missing("audit");
  return cycle;
}

async function auditors(tx: WorkspaceTransaction, cycleId: string) {
  const { rows } = await tx.execute<{ member_id: string }>(sql`SELECT member_id FROM audit_assignees WHERE cycle_id = ${cycleId} AND active`);
  return rows.map(({ member_id }) => member_id);
}

async function checkReviewer(tx: WorkspaceTransaction, cycleId: string) {
  const { rows } = await tx.execute(sql`SELECT m.id FROM memberships m WHERE m.active AND m.role = 'manager'
    AND NOT EXISTS (SELECT 1 FROM audit_assignees aa WHERE aa.cycle_id = ${cycleId} AND aa.member_id = m.id)
    ORDER BY m.id LIMIT 1 FOR SHARE`);
  if (!rows.length) throw conflict("Keep one active Asset Manager outside the audit team to review findings.");
}

export async function activateAudit(tx: WorkspaceTransaction, workspaceId: string, id: string, now: Date, timezone: string) {
  const cycle = await lockCycle(tx, id);
  if (cycle.state !== "scheduled" || cycle.opens_on > localDate(now, timezone)) return false;
  await checkReviewer(tx, id);
  await tx.execute(sql`
    INSERT INTO audit_items (workspace_id,cycle_id,asset_id,expected_tag,expected_name,expected_location,expected_holder,expected_version,created_at,updated_at)
    SELECT ${workspaceId},${id},a.id,a.tag,a.name,a.location,x.snapshot_holder,a.version,${now},${now}
    FROM assets a LEFT JOIN assignments x ON x.workspace_id = a.workspace_id AND x.asset_id = a.id AND x.ended_at IS NULL
    WHERE a.lifecycle IS DISTINCT FROM 'disposed'
      AND ${cycle.department_id ? sql`a.home_department_id = ${cycle.department_id}` : sql`a.location = ${cycle.location}`}
    ORDER BY a.id ON CONFLICT (workspace_id,cycle_id,asset_id) DO NOTHING
  `);
  await tx.execute(sql`UPDATE audit_cycles SET state = 'open',opened_at = ${now},updated_at = ${now},version = version + 1 WHERE id = ${id}`);
  const { rows: [event] } = await tx.execute<{ id: string }>(sql`
    INSERT INTO events (workspace_id,actor_label,action,entity_type,entity_id,entity_label,occurred_at,correlation_id,department_id)
    VALUES (${workspaceId},'AssetFlow scheduler','audit.opened','audit',${id},${cycle.name},${now},${randomUUID()},${cycle.department_id})
    RETURNING id
  `);
  await notify(tx, workspaceId, now, await auditors(tx, id), {
    eventId: event.id, kind: "info", title: `${cycle.name} opened`, message: "Your audit checklist is ready.", href: `/audits/${id}`,
  });
  return true;
}

export function scheduleAudit(options: Mutation, input: z.infer<typeof cycleSchema>) {
  return runCommand({ ...options, command: "audit.schedule", input, roles: ["admin"] }, async (context) => {
    const { tx, actor, now } = context;
    const today = localDate(now, actor.timezone);
    if (input.opensOn < today) throw invalid("Choose today or a future opening date.");
    let scopeLabel = input.location;
    if (input.departmentId) {
      const { rows: [department] } = await tx.execute<{ name: string }>(sql`SELECT name FROM departments WHERE id = ${input.departmentId} AND active`);
      if (!department) throw invalid("Choose an active department.");
      scopeLabel = department.name;
    } else {
      const { rows } = await tx.execute(sql`SELECT id FROM assets WHERE location = ${input.location} AND lifecycle IS DISTINCT FROM 'disposed' LIMIT 1`);
      if (!rows.length) throw invalid("Choose a location with assets.");
    }
    const { rows: members } = await tx.execute<{ id: string; display_name: string }>(sql`
      SELECT id,display_name FROM memberships WHERE active AND id IN (${sql.join(input.auditors.map((id) => sql`${id}`),sql`, `)}) ORDER BY id FOR SHARE
    `);
    if (members.length !== input.auditors.length) throw invalid("Choose active auditors for this workspace.");
    const { rows: [cycle] } = await tx.execute<{ id: string; state: string; version: number }>(sql`
      INSERT INTO audit_cycles (workspace_id,name,department_id,location,scope_label,opens_on,closes_on,created_by,created_at,updated_at)
      VALUES (${actor.workspaceId},${input.name},${input.departmentId},${input.location},${scopeLabel},${input.opensOn},${input.closesOn},
        ${actor.id},${now},${now}) RETURNING id,state,version
    `);
    for (const member of members) {
      await tx.execute(sql`
        INSERT INTO audit_assignees (workspace_id,cycle_id,member_id,member_label,created_at,updated_at)
        VALUES (${actor.workspaceId},${cycle.id},${member.id},${member.display_name},${now},${now})
      `);
    }
    await checkReviewer(tx, cycle.id);
    await recordEvent(context, { action: "audit.scheduled", entityType: "audit", entityId: cycle.id, label: input.name,
      departmentId: input.departmentId, changes: { opensOn: input.opensOn, closesOn: input.closesOn, scope: scopeLabel } });
    if (input.opensOn === today) {
      await activateAudit(tx, actor.workspaceId, cycle.id, now, actor.timezone);
      return { ...cycle, state: "open", version: cycle.version + 1 };
    }
    await tx.execute(sql`
      INSERT INTO outbox (workspace_id,kind,entity_id,occurrence,due_at,created_at,updated_at)
      VALUES (${actor.workspaceId},'audit.open',${cycle.id},${input.opensOn},
        (${input.opensOn}::date::timestamp AT TIME ZONE ${actor.timezone}),${now},${now})
    `);
    return cycle;
  });
}

export function replaceAuditor(options: Mutation, id: string, input: z.infer<typeof replaceSchema>) {
  return runCommand({ ...options, command: "audit.replace", roles: ["admin"], input: { id, ...input } }, async context => {
    const { tx, actor, now } = context;
    const cycle = await lockCycle(tx, id);
    assertVersion(input.expectedVersion, cycle.version);
    if (cycle.state === "closed") throw conflict("The report is locked.");
    const { rows: [replacement] } = await tx.execute<{ display_name: string }>(sql`SELECT display_name FROM memberships
      WHERE id = ${input.to} AND active AND NOT EXISTS (SELECT 1 FROM findings WHERE cycle_id = ${id} AND reviewer_id = ${input.to}) FOR SHARE`);
    if (!replacement || input.from === input.to) throw invalid("Choose a different active member who has not reviewed this audit.");
    const { rows: [prior] } = await tx.execute(sql`UPDATE audit_assignees SET active = false,updated_at = ${now}
      WHERE cycle_id = ${id} AND member_id = ${input.from} AND active RETURNING member_label`);
    if (!prior) throw conflict("Refresh the audit team.");
    const result = await tx.execute(sql`INSERT INTO audit_assignees(workspace_id,cycle_id,member_id,member_label,created_at,updated_at)
      VALUES (${actor.workspaceId},${id},${input.to},${replacement.display_name},${now},${now})
      ON CONFLICT (workspace_id,cycle_id,member_id) DO UPDATE SET active = true,updated_at = ${now}
      WHERE NOT audit_assignees.active RETURNING id`);
    if (!result.rows.length) throw conflict("That auditor is already assigned.");
    await checkReviewer(tx, id);
    await tx.execute(sql`UPDATE audit_cycles SET version = version + 1,updated_at = ${now} WHERE id = ${id}`);
    const eventId = await recordEvent(context, { action: "audit.reassigned", entityType: "audit", entityId: id, label: cycle.name,
      changes: { before: prior.member_label, after: replacement.display_name } });
    await notify(tx, actor.workspaceId, now, [input.to], { eventId, kind: "info", title: cycle.name, message: "You are now an auditor.", href: `/audits/${id}` });
    return { id };
  });
}

export function observeItem(options: Mutation, cycleId: string, assetId: string, input: z.infer<typeof observationSchema>) {
  return runCommand({ ...options, command: "audit.observe", input: { cycleId, assetId, ...input } }, async (context) => {
    const { tx, actor, now } = context;
    const cycle = await lockCycle(tx, cycleId);
    if (!(await auditors(tx, cycle.id)).includes(actor.id)) forbidden("Only an assigned auditor can record observations.");
    if (cycle.state !== "open") throw conflict("Only an open audit can accept observations.");
    const asset = await lockAsset(context, assetId);
    const { rows: [item] } = await tx.execute<Item>(sql`SELECT * FROM audit_items WHERE cycle_id = ${cycleId} AND asset_id = ${assetId} FOR UPDATE`);
    if (!item) missing("checklist item");
    assertVersion(input.expectedVersion, item.version);
    if (input.attachmentId) {
      const { rows } = await tx.execute(sql`SELECT id FROM attachments WHERE id = ${input.attachmentId} AND owner_id = ${actor.id}
        AND asset_id = ${assetId} AND purpose = 'audit' AND state = 'clean'`);
      if (!rows.length) missing("evidence");
    }
    if (item.observed) {
      await tx.execute(sql`UPDATE audit_items i SET revisions = revisions || jsonb_build_object(
        'version',i.version,'observed',i.observed,'location',i.observed_location,'notes',i.notes,
        'attachment',i.attachment_id,'by',i.verifier_label,'at',i.verified_at,
        'reviews',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',kind,'state',state,'reviewer',reviewer_label,'reason',decision_reason))
          FROM findings WHERE item_id = i.id AND state <> 'superseded'),'[]'::jsonb)) WHERE i.id = ${item.id}`);
    }
    const prior = await tx.execute(sql`
      UPDATE findings SET state = 'superseded',version = version + 1,updated_at = ${now} WHERE item_id = ${item.id} AND state <> 'superseded' RETURNING kind
    `);
    const { rows: [saved] } = await tx.execute<{ id: string; version: number }>(sql`
      UPDATE audit_items SET observed = ${input.observed},observed_location = ${input.observedLocation},observed_asset_version = ${asset.version},
        notes = ${input.notes},attachment_id = ${input.attachmentId},verifier_id = ${actor.id},verifier_label = ${actor.name},
        verified_at = ${now},updated_at = ${now},version = version + 1 WHERE id = ${item.id} RETURNING id,version
    `);
    const kinds = [];
    if (input.observed !== "verified") kinds.push(input.observed);
    if (input.observedLocation && input.observedLocation !== item.expected_location) kinds.push("location");
    if (prior.rows.length && !kinds.length) kinds.push("reversal");
    for (const kind of kinds) {
      await tx.execute(sql`
        INSERT INTO findings (workspace_id,cycle_id,item_id,observation_version,kind,created_at,updated_at)
        VALUES (${actor.workspaceId},${cycleId},${item.id},${saved.version},${kind},${now},${now})
      `);
    }
    const eventId = await recordEvent(context, { action: "audit.observed", entityType: "audit", entityId: cycleId, label: cycle.name,
      departmentId: cycle.department_id, changes: { assetId, tag: asset.tag, observation: input.observed, discrepancies: kinds } });
    if (kinds.length) {
      const { rows: managers } = await tx.execute<{ id: string }>(sql`SELECT id FROM memberships m WHERE role = 'manager' AND active AND NOT EXISTS (SELECT 1 FROM audit_assignees aa WHERE aa.member_id = m.id AND aa.cycle_id = ${cycleId})`);
      await notify(tx, actor.workspaceId, now, managers.map(({ id }) => id), {
        eventId, kind: "alert", title: `${asset.tag} audit discrepancy`, message: `${cycle.name} has a new observation to review.`, href: `/audits/${cycleId}`,
      });
    }
    return saved;
  });
}

export function decideFinding(options: Mutation, id: string, input: z.infer<typeof findingSchema>) {
  return runCommand({ ...options, command: "audit.finding", input: { id, ...input }, roles: ["manager"] }, async (context) => {
    const { tx, actor, now } = context;
    const { rows: [pointer] } = await tx.execute<{ cycle_id: string }>(sql`SELECT cycle_id FROM findings WHERE id = ${id}`);
    if (!pointer) missing("finding");
    const cycle = await lockCycle(tx, pointer.cycle_id);
    if (cycle.state !== "open") throw conflict("This report is locked.");
    if ((await tx.execute(sql`SELECT 1 FROM audit_assignees WHERE cycle_id = ${cycle.id} AND member_id = ${actor.id}`)).rows.length) forbidden("An independent Asset Manager must review the discrepancy.");
    const { rows: [finding] } = await tx.execute<{ state: string; version: number; asset_id: string; observed_asset_version: number }>(sql`
      SELECT f.state,f.version,i.asset_id,i.observed_asset_version FROM findings f JOIN audit_items i ON i.id = f.item_id
      WHERE f.id = ${id} FOR UPDATE OF f
    `);
    assertVersion(input.expectedVersion, finding.version);
    if (finding.state !== "pending") throw conflict("This finding is already decided or was superseded.");
    const asset = await lockAsset(context, finding.asset_id);
    if (asset.version !== finding.observed_asset_version) throw conflict("The asset changed. Ask an assigned auditor to reinspect it.");
    const { rows: [saved] } = await tx.execute<{ id: string; state: string; version: number }>(sql`
      UPDATE findings SET state = ${input.decision},decision_reason = ${input.reason},reviewer_id = ${actor.id},reviewer_label = ${actor.name},
        decided_at = ${now},updated_at = ${now},version = version + 1 WHERE id = ${id} RETURNING id,state,version
    `);
    await recordEvent(context, { action: `audit.finding_${input.decision}`, entityType: "audit", entityId: cycle.id, label: cycle.name,
      departmentId: cycle.department_id, changes: { findingId: id, assetId: asset.id, reason: input.reason } });
    return saved;
  });
}

export function closeAudit(options: Mutation, id: string, expectedVersion: number) {
  return runCommand({ ...options, command: "audit.close", input: { id, expectedVersion }, roles: ["admin"] }, async (context) => {
    const { tx, actor, now } = context;
    const cycle = await lockCycle(tx, id);
    assertVersion(expectedVersion, cycle.version);
    if (cycle.state !== "open") throw conflict("Only an open audit can be closed.");
    const { rows: items } = await tx.execute<Item>(sql`SELECT * FROM audit_items WHERE cycle_id = ${id} ORDER BY asset_id`);
    if (items.some((item) => !item.observed)) throw conflict("Complete all checklist items before closing.");
    const { rows: findings } = await tx.execute<{ id: string; item_id: string; kind: string; state: string; decision_reason: string | null }>(sql`
      SELECT id,item_id,kind,state,decision_reason FROM findings WHERE cycle_id = ${id} AND state <> 'superseded' ORDER BY item_id,id
    `);
    if (findings.some(f => f.kind === "reversal" && f.state === "dismissed")) throw conflict("A manager rejected the reversal. Reinspect the item before closing.");
    if (findings.some((finding) => finding.state === "pending")) throw conflict("Resolve all discrepancies before closing.");
    const assets: LockedAsset[] = [];
    for (const item of items) assets.push(await lockAsset(context, item.asset_id));
    const stale = items.filter((item,index) => item.observed_asset_version !== assets[index].version);
    if (stale.length) throw new HttpError(409, "AUDIT_REINSPECTION_REQUIRED", "One or more assets changed after inspection. Record fresh observations before closing.",
      { assetIds: stale.map((item) => item.asset_id) });
    const accepted = new Map<string, typeof findings>();
    for (const finding of findings) if (finding.state === "confirmed") {
      accepted.set(finding.item_id, [...(accepted.get(finding.item_id) ?? []), finding]);
    }
    for (const [index, item] of items.entries()) {
      const changes = accepted.get(item.id) ?? [];
      const asset = assets[index];
      const loss = changes.find((finding) => finding.kind === "missing");
      if (loss) {
        if (!asset.lifecycle) {
          await reconcileLoss(context, asset);
          await tx.execute(sql`UPDATE assets SET lifecycle = 'lost',version = version + 1,updated_at = ${now} WHERE id = ${asset.id}`);
          await recordEvent(context, { action: "asset.lose", entityType: "asset", entityId: asset.id, label: `${asset.tag} · ${asset.name}`,
            departmentId: asset.home_department_id, changes: { before: null, after: "lost", auditId: id, reason: loss.decision_reason } });
        }
        continue;
      }
      if (changes.some((finding) => finding.kind === "location") && item.observed_location && item.observed_location !== asset.location) {
        await tx.execute(sql`UPDATE assets SET location = ${item.observed_location},updated_at = ${now},version = version + 1 WHERE id = ${asset.id}`);
        await recordEvent(context, { action: "asset.location_corrected", entityType: "asset", entityId: asset.id, label: `${asset.tag} · ${asset.name}`,
          departmentId: asset.home_department_id, changes: { before: asset.location, after: item.observed_location, auditId: id } });
      }
      if (changes.some((finding) => finding.kind === "damaged") && !asset.lifecycle) {
        await openRepair(context, asset, { assetId: asset.id, description: `Damage confirmed in ${cycle.name}. ${item.notes ?? ""}`.slice(0, 2000),
          priority: "normal", attachmentId: null });
      }
    }
    const { rows: [saved] } = await tx.execute<{ id: string; state: string; version: number }>(sql`
      UPDATE audit_cycles SET state = 'closed',closed_at = ${now},closed_by = ${actor.id},version = version + 1,updated_at = ${now}
      WHERE id = ${id} RETURNING id,state,version
    `);
    await recordEvent(context, { action: "audit.closed", entityType: "audit", entityId: id, label: cycle.name,
      departmentId: cycle.department_id, changes: { items: items.length, findings: findings.length } });
    return saved;
  });
}

export function addCorrection(options: Mutation, id: string, input: z.infer<typeof correctionSchema>) {
  return runCommand({ ...options, command: "audit.correction", input: { id, ...input }, roles: ["admin"] }, async (context) => {
    const { tx, actor, now } = context;
    const cycle = await lockCycle(tx, id);
    assertVersion(input.expectedVersion, cycle.version);
    if (cycle.state !== "closed") throw conflict("Corrections reference reports that have been closed.");
    const { rows: [record] } = await tx.execute<{ id: string }>(sql`
      INSERT INTO audit_corrections (workspace_id,cycle_id,actor_id,actor_label,reason,created_at)
      VALUES (${actor.workspaceId},${id},${actor.id},${actor.name},${input.reason},${now}) RETURNING id
    `);
    await recordEvent(context, { action: "audit.correction_recorded", entityType: "audit", entityId: id, label: cycle.name,
      departmentId: cycle.department_id, changes: { correctionId: record.id } });
    return record;
  });
}
