import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Actor } from "@/server/auth/actor";
import { systemClock } from "@/server/clock";
import { database } from "@/server/db/client";
import { assertVersion, missing, recordEvent, runCommand } from "@/server/db/commands";
import { withWorkspace } from "@/server/db/scope";
import { HttpError } from "@/server/http";
import { getObject, putObject, removeObject } from "@/server/storage/objects";
import { detectMime, maxFileSize, scanObject } from "@/server/storage/validation";
import { scopedAsset } from "./queries";
import { lockAsset } from "./service";

type FileInput = { assetId: string; expectedVersion: number; purpose: "asset" | "repair" | "audit"; file: File };
type Mutation = { actor: Actor; key: string };

export async function attachFile(options: Mutation, input: FileInput) {
  const { actor } = options;
  if (input.purpose === "asset" && actor.role !== "manager") throw new HttpError(403, "FORBIDDEN", "Only Asset Managers can attach inventory files.");
  if (!input.file.size || input.file.size > maxFileSize) {
    throw new HttpError(422, "FILE_SIZE", "Choose a file up to 5 MB.");
  }
  const bytes = Buffer.from(await input.file.arrayBuffer());
  const mime = detectMime(bytes);
  if (!mime || input.file.type !== mime) throw new HttpError(422, "INVALID_FILE", "Choose a valid JPEG, PNG, WebP or PDF file.");
  if (input.purpose === "repair" && !mime.startsWith("image/")) {
    throw new HttpError(422, "INVALID_FILE", "Choose a JPEG, PNG or WebP photo for this repair.");
  }
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const name = input.file.name.replace(/[\\/\u0000-\u001f\u007f]/g, "_").slice(0, 160).trim() || "attachment";
  const key = `${actor.workspaceId}/${randomUUID()}`;
  let stored = false;

  try {
    return await runCommand({ ...options, command: "asset.attach", roles: input.purpose === "asset" ? ["manager"] : undefined,
      input: { assetId: input.assetId, expectedVersion: input.expectedVersion, checksum, name, purpose: input.purpose },
    }, async (context) => {
      const { tx, now } = context;
      const asset = await lockAsset(context, input.assetId);
      if (input.purpose === "audit") {
        const { rows } = await tx.execute(sql`SELECT i.id FROM audit_items i
          JOIN audit_cycles c ON c.id = i.cycle_id AND c.state = 'open'
          JOIN audit_assignees aa ON aa.cycle_id = c.id AND aa.member_id = ${context.actor.id}
          WHERE i.asset_id = ${asset.id} LIMIT 1`);
        if (!rows.length) missing("checklist item");
      } else if (!await scopedAsset(tx, context.actor, asset.id, now)) missing("asset");
      assertVersion(input.expectedVersion, asset.version);
      if (asset.lifecycle === "disposed") throw new HttpError(409, "ASSET_CONFLICT", "Disposed assets are locked.");
      await putObject(key, bytes, mime);
      stored = true;
      const clean = await scanObject(bytes).catch(() => {
        throw new HttpError(503, "SCAN_UNAVAILABLE", "The file scan is unavailable. Try the upload again later.");
      });
      if (!clean) throw new HttpError(422, "FILE_REJECTED", "This file did not pass the safety scan.");
      const { rows: [attachment] } = await tx.execute<{ id: string }>(sql`
        INSERT INTO attachments (workspace_id,asset_id,owner_id,filename,object_key,mime,size_bytes,checksum,state,purpose,created_at,updated_at)
        VALUES (${actor.workspaceId},${asset.id},${actor.id},${name},${key},${mime},${bytes.length},${checksum},'clean',
          ${input.purpose},${now},${now}) RETURNING id
      `);
      if (input.purpose === "asset") await tx.execute(sql`UPDATE assets SET version = version + 1,updated_at = ${now} WHERE id = ${asset.id}`);
      await recordEvent(context, { action: input.purpose === "asset" ? "asset.attachment_added" : "asset.evidence_added", entityType: "asset", entityId: asset.id,
        label: `${asset.tag} · ${asset.name}`, departmentId: asset.home_department_id, changes: input.purpose === "asset" ? { filename: name } : {} });
      return { id: attachment.id, version: asset.version + Number(input.purpose === "asset") };
    });
  } catch (error) {
    if (stored) await removeObject(key).catch(() => console.error(JSON.stringify({ error: "QUARANTINE_CLEANUP_FAILED" })));
    throw error;
  }
}

export async function authorizedFile(actor: Actor, id: string) {
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows: [file] } = await tx.execute<{
      asset_id: string; filename: string; object_key: string; mime: string; size_bytes: number;
      current_holder: boolean; evidence_owner: boolean; purpose: "asset" | "repair" | "audit";
    }>(sql`
      SELECT f.asset_id,f.filename,f.object_key,f.mime,f.size_bytes,f.purpose,
        (f.owner_id = ${actor.id} OR EXISTS(SELECT id FROM repairs WHERE attachment_id = f.id AND technician_id = ${actor.id})
          OR EXISTS(SELECT i.id FROM audit_items i LEFT JOIN audit_assignees aa ON aa.cycle_id = i.cycle_id AND aa.member_id = ${actor.id}
            WHERE i.attachment_id = f.id AND (${actor.role === "admin"} OR aa.id IS NOT NULL))) AS evidence_owner,
        EXISTS(SELECT id FROM assignments WHERE asset_id = f.asset_id AND ended_at IS NULL AND holder_member_id = ${actor.id}) AS current_holder
      FROM attachments f WHERE f.id = ${id} AND f.state = 'clean' AND f.fixture IS NULL
    `);
    if (!file || (file.purpose === "asset" && !await scopedAsset(tx, actor, file.asset_id, systemClock.now()))) missing("attachment");
    if (file.purpose === "asset") {
      if (!file.current_holder && actor.role !== "manager" && actor.role !== "admin") missing("attachment");
    } else if (!file.evidence_owner && actor.role !== "manager") missing("attachment");
    return file;
  });
}

export async function downloadFile(actor: Actor, id: string) {
  const file = await authorizedFile(actor, id);
  const body = await getObject(file.object_key);
  if (!body) missing("attachment");
  return new Response(body, { headers: {
    "Content-Type": file.mime,
    "Content-Length": String(file.size_bytes),
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename).replaceAll("'", "%27")}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  } });
}
