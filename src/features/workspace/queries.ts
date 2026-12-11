import "server-only";
import { sql } from "drizzle-orm";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { withWorkspace } from "@/server/db/scope";

export function unreadCount(actor: Actor) {
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows: [row] } = await tx.execute<{ unread: number }>(sql`
      SELECT count(*)::int AS unread FROM notifications WHERE recipient_id = ${actor.id} AND read_at IS NULL
    `);
    return row.unread;
  });
}
