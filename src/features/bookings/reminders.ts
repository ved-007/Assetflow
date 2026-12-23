import "server-only";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { localDate } from "@/server/clock";
import { notify } from "@/features/inbox/notifications";
import type { WorkspaceTransaction } from "@/server/db/scope";

export function bookingNotice(asset: string, id: string, start: string | Date, end: string | Date, timeZone: string) {
  const date = localDate(new Date(start), timeZone);
  const formatter = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone });
  return { href: `/bookings?asset=${asset}&date=${date}#booking-${id}`,
    message: `${formatter.formatRange(new Date(start), new Date(end))} (${timeZone})` };
}

export async function deliverBookingReminder(tx: WorkspaceTransaction, workspaceId: string, id: string, occurrence: string, now: Date) {
  const { rows: [booking] } = await tx.execute<{
    timezone: string; starts_at: Date; ends_at: Date; asset_id: string; tag: string; name: string; organizer_id: string; department_id: string | null;
  }>(sql`
    SELECT w.timezone,b.starts_at,b.ends_at,a.id AS asset_id,a.tag,a.name,b.organizer_id,b.department_id FROM bookings b JOIN workspaces w ON w.id = b.workspace_id
    JOIN assets a ON a.id = b.asset_id AND a.workspace_id = b.workspace_id
    WHERE b.id = ${id} AND b.version::text = ${occurrence} AND b.cancelled_at IS NULL AND b.starts_at > ${now}
  `);
  if (!booking) return false;
  const { rows: [event] } = await tx.execute<{ id: string }>(sql`
    INSERT INTO events (workspace_id,actor_label,action,entity_type,entity_id,entity_label,occurred_at,correlation_id,department_id)
    VALUES (${workspaceId},'AssetFlow scheduler','booking.reminder','booking',${id},${booking.tag + " · " + booking.name},${now},${randomUUID()},${booking.department_id})
    RETURNING id
  `);
  await notify(tx, workspaceId, now, [booking.organizer_id], {
    eventId: event.id, kind: "booking", title: `${booking.name} starts soon`, ...bookingNotice(booking.asset_id,id,booking.starts_at,booking.ends_at,booking.timezone), dedupeKey: `booking-reminder:${id}:${occurrence}`,
  });
  return true;
}
