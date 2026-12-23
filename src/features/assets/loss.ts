import "server-only";
import { sql } from "drizzle-orm";
import { notify } from "@/features/inbox/notifications";
import { ensureNoActiveRepair } from "@/features/maintenance/availability";
import { recordEvent, type CommandContext } from "@/server/db/commands";
import type { LockedAsset } from "./service";

export async function expireRequests(context: CommandContext, asset: LockedAsset, reason: string) {
  const { tx, actor, now } = context;
  const { rows } = await tx.execute<{ id: string; requester_id: string }>(sql`
    UPDATE custody_requests SET state = 'stale',decision_reason = ${reason},version = version + 1,updated_at = ${now}
    WHERE asset_id = ${asset.id} AND state = 'requested' RETURNING id,requester_id`);
  for (const request of rows) {
    const eventId = await recordEvent(context, { action: "custody.expired", entityType: "asset", entityId: asset.id,
      label: `${asset.tag} · ${asset.name}`, departmentId: asset.home_department_id, changes: { reason, requestId: request.id } });
    await notify(tx, actor.workspaceId, now, [request.requester_id], { eventId, kind: "info", title: `${asset.tag} request closed`,
      message: reason, href: `/custody?request=${request.id}` });
  }
}

export async function reconcileLoss(context: CommandContext, asset: LockedAsset) {
  const { tx, actor, now } = context;
  await ensureNoActiveRepair(tx, asset.id);
  await expireRequests(context, asset, "This asset was marked lost.");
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
