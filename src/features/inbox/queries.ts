import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { decodeCursor, encodeCursor } from "@/server/db/cursors";
import { withWorkspace } from "@/server/db/scope";

export type InboxFilter = "all" | "unread" | "alert" | "approval" | "booking";
const inboxCursorSchema = z.strictObject({ createdAt: z.string().min(1), id: z.uuid() });

export function inboxFilter(value: string | undefined): InboxFilter {
  return value === "unread" || value === "alert" || value === "approval" || value === "booking" ? value : "all";
}

export async function inbox(actor: Actor, filter: InboxFilter = "all", options: { cursor?: string; limit?: number } = {}) {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const cursor = decodeCursor(options.cursor, inboxCursorSchema);
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const predicate = filter === "unread"
      ? sql`read_at IS NULL`
      : filter === "all"
        ? sql`true`
        : sql`kind = ${filter}`;
    const { rows } = await tx.execute<{
      id: string; title: string; message: string; href: string; kind: Exclude<InboxFilter, "unread"> | "info";
      read_at: string | null; created_at: string; version: number;
    }>(sql`
      SELECT id,title,message,href,kind,read_at::text,created_at::text,version FROM notifications
      WHERE recipient_id = ${actor.id} AND ${predicate}
        AND ${cursor ? sql`(created_at < ${cursor.createdAt}::timestamptz
          OR (created_at = ${cursor.createdAt}::timestamptz AND id > ${cursor.id}::uuid))` : sql`true`}
      ORDER BY created_at DESC,id LIMIT ${limit + 1}
    `);
    const last = rows.at(limit - 1);
    const next = rows.length > limit && last
      ? encodeCursor({ createdAt: last.created_at, id: last.id })
      : null;
    const { rows: [summary] } = await tx.execute<{ unread: number }>(sql`
      SELECT count(*)::int AS unread FROM notifications WHERE recipient_id = ${actor.id} AND read_at IS NULL
    `);
    return { rows: rows.slice(0, limit), next, unread: summary.unread };
  });
}
