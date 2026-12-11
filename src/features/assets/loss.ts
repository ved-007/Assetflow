import "server-only";
import { sql } from "drizzle-orm";
import { notify } from "@/features/inbox/notifications";
import { ensureNoActiveRepair } from "@/features/maintenance/availability";
import { recordEvent, type CommandContext } from "@/server/db/commands";
import type { LockedAsset } from "./service";

export async function reconcileLoss(context: CommandContext, asset: LockedAsset) {
  const { tx, actor, now } = context;
  await ensureNoActiveRepair(tx, asset.id);
  await tx.execute(sql`
    UPDATE custody_requests SET state = 'stale',version = version + 1,updated_at = ${now}
    WHERE asset_id = ${asset.id} AND state = 'requested'
  `);
  await tx.execute(sql`
    UPDATE assignments SET ended_at = greatest(${now}::timestamptz,starts_at + interval '1 microsecond'),
      end_reason = 'asset_lost',version = version + 1,updated_at = ${now}
    WHERE asset_id = ${asset.id} AND ended_at IS NULL
  `);
  const { rows: bookings } = await tx.execute<{ id: string; organizer_id: string; starts_at: Date | string }>(sql`
    SELECT id,organizer_id,starts_at FROM bookings WHERE asset_id = ${asset.id} AND cancelled_at IS NULL AND ends_at > ${now}
    ORDER BY id FOR UPDATE
  `);
  for (const booking of bookings) {
    const ongoing = new Date(booking.starts_at) < now;
    await tx.execute(ongoing ? sql`
      UPDATE bookings SET ends_at = ${now},cancellation_reason = 'asset_lost',version = version + 1,updated_at = ${now} WHERE id = ${booking.id}
    ` : sql`
      UPDATE bookings SET cancelled_at = ${now},cancellation_reason = 'asset_lost',version = version + 1,updated_at = ${now} WHERE id = ${booking.id}
    `);
    await tx.execute(sql`UPDATE outbox SET completed_at = ${now},updated_at = ${now}
      WHERE entity_id = ${booking.id} AND kind = 'booking.reminder' AND completed_at IS NULL`);
    const eventId = await recordEvent(context, { action: ongoing ? "booking.interrupted_for_loss" : "booking.cancelled_for_loss",
      entityType: "booking", entityId: booking.id, label: `${asset.tag} · ${asset.name}`,
      departmentId: asset.home_department_id, changes: { assetId: asset.id } });
    await notify(tx, actor.workspaceId, now, [booking.organizer_id], { eventId, kind: "booking",
      title: `${asset.name} booking ${ongoing ? "ended" : "cancelled"}`, message: `${asset.tag} was marked lost.`, href: "/bookings" });
  }
}
