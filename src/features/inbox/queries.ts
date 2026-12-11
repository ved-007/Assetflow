import "server-only";
import { sql } from "drizzle-orm";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { withWorkspace } from "@/server/db/scope";

export type InboxFilter = "all" | "alert" | "approval" | "booking";
export function inboxFilter(value: string | undefined): InboxFilter {
  return value === "alert" || value === "approval" || value === "booking" ? value : "all";
}

export async function inbox(actor: Actor, filter: InboxFilter = "all") {
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows } = await tx.execute<{
      id: string; title: string; message: string; href: string; kind: InboxFilter | "info";
      read_at: string | null; created_at: string; version: number;
    }>(sql`
      SELECT id,title,message,href,kind,read_at::text,created_at::text,version FROM notifications
      WHERE recipient_id = ${actor.id} AND (${filter} = 'all' OR kind = ${filter})
      ORDER BY created_at DESC,id LIMIT 100
    `);
    const { rows: [summary] } = await tx.execute<{ unread: number }>(sql`
      SELECT count(*)::int AS unread FROM notifications WHERE recipient_id = ${actor.id} AND read_at IS NULL
    `);
    return { rows, unread: summary.unread };
  });
}
