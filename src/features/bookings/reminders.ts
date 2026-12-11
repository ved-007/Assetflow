import "server-only";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { notify } from "@/features/inbox/notifications";
import type { WorkspaceTransaction } from "@/server/db/scope";

export async function deliverBookingReminder(tx: WorkspaceTransaction, workspaceId: string, id: string, occurrence: string, now: Date) {
  const { rows: [booking] } = await tx.execute<{
    asset_id: string; tag: string; name: string; organizer_id: string; department_id: string | null;
  }>(sql`
    SELECT a.id AS asset_id,a.tag,a.name,b.organizer_id,b.department_id FROM bookings b
    JOIN assets a ON a.id = b.asset_id AND a.workspace_id = b.workspace_id
    WHERE b.id = ${id} AND b.version::text = ${occurrence} AND b.cancelled_at IS NULL AND b.starts_at > ${now}
  `);
  if (!booking) return;
  const { rows: [event] } = await tx.execute<{ id: string }>(sql`
    INSERT INTO events (workspace_id,actor_label,action,entity_type,entity_id,entity_label,occurred_at,correlation_id,department_id)
    VALUES (${workspaceId},'AssetFlow scheduler','booking.reminder','booking',${id},${booking.tag + " · " + booking.name},${now},${randomUUID()},${booking.department_id})
    RETURNING id
  `);
  await notify(tx, workspaceId, now, [booking.organizer_id], {
    eventId: event.id, kind: "booking", title: `${booking.name} starts soon`, message: `Your reservation for ${booking.tag} is coming up.`,
    href: `/bookings?asset=${booking.asset_id}`, dedupeKey: `booking-reminder:${id}:${occurrence}`,
  });
}
