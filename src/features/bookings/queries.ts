import "server-only";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "@/server/auth/actor";
import { localDate, systemClock, type Clock } from "@/server/clock";
import { database } from "@/server/db/client";
import { withWorkspace } from "@/server/db/scope";
import type { calendarFilters } from "./schema";
import { canManageBooking, type BookingRecord } from "./service";
import { activeRepair } from "@/features/maintenance/availability";
import { dayRange, localInstants, nextFree } from "./time";

export type Resource = { unavailable: boolean; id: string; tag: string; name: string; location: string };
export type Slot = {
  id: string; tag: string; name: string; startsAt: string; endsAt: string;
  state: "Upcoming" | "Ongoing" | "Completed" | "Cancelled"; version: number; manageable: boolean; label: string;
};

export async function schedule(actor: Actor, filters: z.infer<typeof calendarFilters>, clock: Clock = systemClock) {
  const now = clock.now();
  const date = filters.date ?? localDate(now, actor.timezone);
  const days = filters.view === "week" ? 7 : 1;
  const range = dayRange(date, actor.timezone, days);
  return withWorkspace(database(), actor.workspaceId, async (tx) => {
    const { rows: resources } = await tx.execute<Resource>(sql`SELECT id,tag,name,location,${activeRepair(sql`a.id`)} AS unavailable FROM assets a WHERE bookable AND lifecycle IS NULL ORDER BY unavailable,lower(name),id`);
    const resource = filters.asset ? resources.find((entry) => entry.id === filters.asset) : resources[0];
    const active = Boolean(filters.active);
    const { rows: entries } = await tx.execute<BookingRecord & { tag: string; name: string; department: string | null }>(sql`
      SELECT b.*,a.tag,a.name,d.name AS department FROM bookings b
      JOIN assets a ON a.id = b.asset_id AND a.workspace_id = b.workspace_id
      LEFT JOIN departments d ON d.id = b.department_id AND d.workspace_id = b.workspace_id
      WHERE (${active} OR b.asset_id = ${resource?.id ?? null})
        AND ${active ? sql`b.cancelled_at IS NULL AND b.starts_at <= ${now} AND b.ends_at > ${now}`
          : sql`b.starts_at < ${range.end} AND b.ends_at > ${range.start}`}
        AND (${!active} OR ${actor.role === "admin" || actor.role === "manager"} OR b.organizer_id = ${actor.id}
          OR (${actor.role === "head"} AND b.department_id = ${actor.departmentId}))
      ORDER BY b.starts_at,b.id
    `);
    const slots: Slot[] = entries.map((row) => ({
      id: row.id, tag: row.tag, name: row.name, startsAt: new Date(row.starts_at).toISOString(), endsAt: new Date(row.ends_at).toISOString(),
      state: row.cancelled_at ? "Cancelled" : new Date(row.starts_at) > now ? "Upcoming" : new Date(row.ends_at) > now ? "Ongoing" : "Completed",
      version: row.version, manageable: canManageBooking(actor, row) && new Date(row.starts_at) > now && !row.cancelled_at,
      label: row.organizer_id === actor.id ? "Your booking" : row.department &&
        (actor.role === "manager" || (actor.role === "head" && row.department_id === actor.departmentId)) ? row.department : "Reserved",
    }));
    const earliest = localInstants(date, "09:00", actor.timezone)[0]?.instant ?? range.start;
    const from = new Date(Math.max(Date.parse(earliest), now.getTime() + 60_000)).toISOString();
    const { rows: intervals } = resource && !resource.unavailable && !active ? await tx.execute<{ starts_at: string | Date; ends_at: string | Date }>(sql`
      SELECT starts_at,ends_at FROM bookings WHERE asset_id = ${resource.id} AND cancelled_at IS NULL
        AND ends_at > ${from} ORDER BY starts_at,id
    `) : { rows: [] };
    const available = resource && !resource.unavailable && !active ? nextFree(from, 60 * 60_000,
      intervals.map((interval) => ({ start: new Date(interval.starts_at).toISOString(), end: new Date(interval.ends_at).toISOString() }))) : null;
    const appointed = actor.role === "head" && (await tx.execute(sql`SELECT id FROM departments WHERE active AND head_id = ${actor.id} AND id = ${actor.departmentId}`)).rows.length > 0;
    return { appointed, resources, resource, slots, date, days, available, refreshedAt: now.toISOString() };
  });
}
