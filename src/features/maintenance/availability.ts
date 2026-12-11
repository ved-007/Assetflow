import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { WorkspaceTransaction } from "@/server/db/scope";
import { HttpError } from "@/server/http";

export function activeRepair(assetId: SQL) {
  return sql`EXISTS (SELECT id FROM repairs r WHERE r.asset_id = ${assetId}
    AND r.state IN ('approved','assigned','in_progress'))`;
}

export async function ensureNoActiveRepair(tx: WorkspaceTransaction, id: string) {
  const { rows: [result] } = await tx.execute<{ active: boolean }>(sql`SELECT ${activeRepair(sql`${id}::uuid`)} AS active`);
  if (result.active) throw new HttpError(409, "ACTIVE_REPAIR", "This asset is under maintenance. Complete the repair before using it.");
}
