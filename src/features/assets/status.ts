import { sql, type SQL } from "drizzle-orm";

export type AssetState = "Available" | "Allocated" | "Reserved" | "Under Maintenance" | "Lost" | "Retired" | "Disposed";

export function visibleState(now: Date, activeRepair: SQL = sql`false`) {
  return sql`CASE
    WHEN a.lifecycle = 'disposed' THEN 'Disposed'
    WHEN a.lifecycle = 'retired' THEN 'Retired'
    WHEN a.lifecycle = 'lost' THEN 'Lost'
    WHEN ${activeRepair} THEN 'Under Maintenance'
    WHEN x.id IS NOT NULL THEN 'Allocated'
    WHEN EXISTS (
      SELECT id FROM bookings b WHERE b.asset_id = a.id AND b.workspace_id = a.workspace_id
      AND b.cancelled_at IS NULL AND b.starts_at <= ${now} AND b.ends_at > ${now}
    ) THEN 'Reserved'
    ELSE 'Available'
  END`;
}
