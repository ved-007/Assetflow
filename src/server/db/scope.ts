import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

export type WorkspaceTransaction = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

/** Sets tenant context on the same connection as the operation, for this transaction only. */
export async function withWorkspace<T>(
  db: NodePgDatabase,
  workspaceId: string,
  operation: (transaction: WorkspaceTransaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (transaction) => {
    await transaction.execute(sql`select set_config('assetflow.workspace_id', ${workspaceId}::uuid::text, true)`);
    return operation(transaction);
  });
}
