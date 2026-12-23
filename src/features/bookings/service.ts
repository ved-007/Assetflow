import "server-only";
import { bookingNotice } from "./reminders";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { lockAsset, type LockedAsset } from "@/features/assets/service";
import { ensureNoActiveRepair } from "@/features/maintenance/availability";
import { notify } from "@/features/inbox/notifications";
import type { Actor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { assertVersion, forbidden, missing, pgCode, recordEvent, runCommand, type CommandContext } from "@/server/db/commands";
import { withWorkspace, type WorkspaceTransaction } from "@/server/db/scope";
import { HttpError } from "@/server/http";
import { cancelSchema, moveSchema, reserveSchema } from "./schema";
import { nextFree } from "./time";

export type BookingRecord = {
  id: string; asset_id: string; organizer_id: string; department_id: string | null;
  starts_at: string | Date; ends_at: string | Date; cancelled_at: string | Date | null; version: number;
};
export type BookingMutation = { actor: Actor; key: string };
const conflict = (message: string) => new HttpError(409, "BOOKING_CONFLICT", message);
const invalid = (message: string) => new HttpError(422, "INVALID_INPUT", message);

export function canManageBooking(actor: Actor, booking: { organizer_id: string; department_id: string | null }) {
  return actor.id === booking.organizer_id || actor.role === "manager" ||
    (actor.role === "head" && actor.departmentId !== null && actor.departmentId === booking.department_id);
}

function validateFuture(now: Date, start: string, end: string) {
  if (Date.parse(start) <= now.getTime()) throw invalid("Choose a start time in the future.");
  if (Date.parse(end) <= Date.parse(start)) throw invalid("The booking must end after it starts.");
}

function eligibleResource(asset: LockedAsset) {
  if (!asset.bookable || asset.lifecycle) throw conflict("This resource is unavailable for bookings.");
}

async function chooseDepartment(context: CommandContext, id: string | null) {
  if (!id) return;
  const { actor, tx } = context;
  if (actor.role !== "head" || actor.departmentId !== id) forbidden("Only the assigned Department Head can book on its behalf.");
  const { rows } = await tx.execute(sql`SELECT id FROM departments WHERE id = ${id} AND head_id = ${actor.id} AND active`);
  if (!rows.length) forbidden("The department booking requires an active Department Head.");
}

async function occupied(tx: WorkspaceTransaction, assetId: string, after: string, except: string | null) {
  const { rows } = await tx.execute<{ starts_at: string | Date; ends_at: string | Date }>(sql`
    SELECT starts_at,ends_at FROM bookings WHERE asset_id = ${assetId} AND cancelled_at IS NULL
      AND ends_at > ${after} AND id IS DISTINCT FROM ${except}::uuid
    ORDER BY starts_at,id
  `);
  return rows.map((booking) => ({ start: new Date(booking.starts_at).toISOString(), end: new Date(booking.ends_at).toISOString() }));
}

async function overlap(tx: WorkspaceTransaction, assetId: string, start: string, end: string, except: string | null) {
  const { rows } = await tx.execute(sql`
    SELECT id FROM bookings WHERE asset_id = ${assetId} AND cancelled_at IS NULL AND id IS DISTINCT FROM ${except}::uuid
      AND tstzrange(starts_at,ends_at,'[)') && tstzrange(${start}::timestamptz,${end}::timestamptz,'[)') LIMIT 1
  `);
  if (rows.length) {
    const alternative = nextFree(start, Date.parse(end) - Date.parse(start), await occupied(tx, assetId, start, except));
    throw new HttpError(409, "BOOKING_OVERLAP", "That slot overlaps an existing booking.", alternative);
  }
}

async function databaseConflict(error: unknown, actor: Actor, assetId: string, startsAt: string, endsAt: string, except: string | null): Promise<never> {
  if (pgCode(error) !== "23P01") throw error;
  const alternative = await withWorkspace(database(), actor.workspaceId, async (tx) =>
    nextFree(startsAt, Date.parse(endsAt) - Date.parse(startsAt), await occupied(tx, assetId, startsAt, except)),
  );
  throw new HttpError(409, "BOOKING_OVERLAP", "That slot overlaps an existing booking.", alternative);
}

async function reminder(context: CommandContext, booking: BookingRecord) {
  const { tx, now, actor } = context;
  const due = new Date(new Date(booking.starts_at).getTime() - 15 * 60_000);
  if (due <= now) return;
  await tx.execute(sql`
    INSERT INTO outbox (workspace_id,kind,entity_id,occurrence,due_at,created_at,updated_at)
    VALUES (${actor.workspaceId},'booking.reminder',${booking.id},${String(booking.version)},${due},${now},${now})
    ON CONFLICT (workspace_id,kind,entity_id,occurrence) DO NOTHING
  `);
}

async function supersedeReminders({ tx, now }: CommandContext, id: string) {
  await tx.execute(sql`
    UPDATE outbox SET completed_at = ${now},updated_at = ${now}
    WHERE entity_id = ${id} AND kind = 'booking.reminder' AND completed_at IS NULL
  `);
}

function view(record: BookingRecord) {
  return { id: record.id, version: record.version, startsAt: new Date(record.starts_at).toISOString(), endsAt: new Date(record.ends_at).toISOString(),
    cancelledAt: record.cancelled_at ? new Date(record.cancelled_at).toISOString() : null };
}

async function bookingEvent(context: CommandContext, asset: LockedAsset, row: BookingRecord, action: string, changes: Record<string, unknown>) {
  const { tx, now, actor } = context;
  const eventId = await recordEvent(context, { action: `booking.${action}`, entityType: "booking", entityId: row.id,
    label: `${asset.tag} · ${asset.name}`, departmentId: row.department_id ?? asset.home_department_id, changes });
  const soon = action !== "cancelled" && new Date(row.starts_at).getTime() - now.getTime() <= 900_000;
  await notify(tx, actor.workspaceId, now, [row.organizer_id], { eventId, kind: "booking", title: `${asset.name} booking ${action}${soon ? " · Starts soon" : ""}`,
    ...bookingNotice(asset.id, row.id, row.starts_at, row.ends_at, actor.timezone) });
}

export async function reserve(options: BookingMutation, input: z.infer<typeof reserveSchema>) {
  try {
    return await runCommand({ ...options, command: "booking.reserve", input }, async (context) => {
      const { tx, actor, now } = context;
      const asset = await lockAsset(context, input.assetId);
      eligibleResource(asset);
      await ensureNoActiveRepair(tx, asset.id);
      validateFuture(now, input.startsAt, input.endsAt);
      await chooseDepartment(context, input.departmentId);
      await overlap(tx, asset.id, input.startsAt, input.endsAt, null);
      const { rows: [created] } = await tx.execute<BookingRecord>(sql`
        INSERT INTO bookings (workspace_id,asset_id,organizer_id,department_id,starts_at,ends_at,created_at,updated_at)
        VALUES (${actor.workspaceId},${asset.id},${actor.id},${input.departmentId},${input.startsAt},${input.endsAt},${now},${now}) RETURNING *
      `);
      await bookingEvent(context, asset, created, "confirmed", { assetId: asset.id, startsAt: input.startsAt, endsAt: input.endsAt });
      await reminder(context, created);
      return view(created);
    });
  } catch (error) {
    return databaseConflict(error, options.actor, input.assetId, input.startsAt, input.endsAt, null);
  }
}

async function lockBooking(context: CommandContext, id: string) {
  const { tx, now, actor } = context;
  const { rows: [pointer] } = await tx.execute<{ asset_id: string }>(sql`SELECT asset_id FROM bookings WHERE id = ${id}`);
  if (!pointer) missing("booking");
  const asset = await lockAsset(context, pointer.asset_id);
  const { rows: [booking] } = await tx.execute<BookingRecord>(sql`SELECT * FROM bookings WHERE id = ${id} FOR UPDATE`);
  if (!canManageBooking(actor, booking)) forbidden("Only the organizer or a responsible manager can change this booking.");
  if (booking.cancelled_at || new Date(booking.starts_at) <= now) throw conflict("Only upcoming bookings can be changed.");
  return { asset, booking };
}

export async function reschedule(options: BookingMutation, id: string, input: z.infer<typeof moveSchema>) {
  let assetId: string | undefined;
  try {
    return await runCommand({ ...options, command: "booking.reschedule", input: { id, ...input } }, async (context) => {
      const { tx, now } = context;
      const { asset, booking } = await lockBooking(context, id);
      assetId = asset.id;
      assertVersion(input.expectedVersion, booking.version);
      eligibleResource(asset);
      await ensureNoActiveRepair(tx, asset.id);
      validateFuture(now, input.startsAt, input.endsAt);
      await overlap(tx, asset.id, input.startsAt, input.endsAt, id);
      const { rows: [saved] } = await tx.execute<BookingRecord>(sql`
        UPDATE bookings SET starts_at = ${input.startsAt},ends_at = ${input.endsAt},version = version + 1,
          updated_at = ${now} WHERE id = ${id} RETURNING *
      `);
      await supersedeReminders(context, id);
      await bookingEvent(context, asset, saved, "rescheduled", { assetId: asset.id, before: view(booking), after: view(saved) });
      await reminder(context, saved);
      return view(saved);
    });
  } catch (error) {
    if (!assetId) throw error;
    return databaseConflict(error, options.actor, assetId, input.startsAt, input.endsAt, id);
  }
}

export function cancelBooking(options: BookingMutation, id: string, input: z.infer<typeof cancelSchema>) {
  return runCommand({ ...options, command: "booking.cancel", input: { id, ...input } }, async (context) => {
    const { tx, now } = context;
    const { asset, booking } = await lockBooking(context, id);
    assertVersion(input.expectedVersion, booking.version);
    const { rows: [saved] } = await tx.execute<BookingRecord>(sql`
      UPDATE bookings SET cancelled_at = ${now},cancellation_reason = ${input.reason},version = version + 1,updated_at = ${now}
      WHERE id = ${id} RETURNING *
    `);
    await supersedeReminders(context, id);
    await bookingEvent(context, asset, saved, "cancelled", { assetId: asset.id, reason: input.reason });
    return view(saved);
  });
}
