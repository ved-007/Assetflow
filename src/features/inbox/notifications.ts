import "server-only";
import { sql } from "drizzle-orm";
import type { WorkspaceTransaction } from "@/server/db/scope";

export type NotificationInput = {
  eventId: string;
  kind: "alert" | "approval" | "booking" | "info";
  title: string;
  message: string;
  href: string;
  dedupeKey?: string;
};

export async function notify(tx: WorkspaceTransaction, workspaceId: string, now: Date, recipients: (string | null | undefined)[], message: NotificationInput) {
  const ids = [...new Set(recipients.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  await tx.execute(sql`
    INSERT INTO notifications (workspace_id,recipient_id,event_id,kind,title,message,href,dedupe_key,created_at,updated_at)
    SELECT ${workspaceId},id,${message.eventId},${message.kind},${message.title},${message.message},${message.href},
      ${message.dedupeKey ?? message.eventId},${now},${now}
    FROM memberships WHERE active AND id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
    ON CONFLICT (workspace_id,recipient_id,dedupe_key) DO NOTHING
  `);
}
