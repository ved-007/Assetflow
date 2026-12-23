import "server-only";
import { sql } from "drizzle-orm";
import { dayRange } from "@/features/bookings/time";
import type { Actor } from "@/server/auth/actor";
import { addLocalDays, localDate, systemClock, type Clock } from "@/server/clock";
import { database } from "@/server/db/client";
import { forbidden } from "@/server/db/commands";
import { withWorkspace } from "@/server/db/scope";
import {
  bookedMinutes, hours, measure, utilizationBuckets, utilizationTrend, weekdays,
  type Filters, type Interval, type Metric, type Report, type TrendAssetSeries,
} from "./model";

type Timestamp = Date | string;
type Span = { asset_id: string; starts_at: Timestamp; ends_at: Timestamp | null };
type Asset = { id: string; tag: string; name: string; category: string; bookable: boolean; acquired_on: string;
  service_due_on: string | null; retire_on: string | null; lifecycle: string | null };
type Lifecycle = { asset_id: string; action: string; occurred_at: Timestamp };

const time = (input: Timestamp) => new Date(input).getTime();
function group<T extends { asset_id: string }>(rows: T[]) {
  const result = new Map<string, T[]>();
  for (const row of rows) {
    const previous = result.get(row.asset_id);
    if (previous) previous.push(row);
    else result.set(row.asset_id, [row]);
  }
  return result;
}

function excludedByLifecycle(events: Lifecycle[], end: number): Interval[] {
  const excluded: Interval[] = [];
  let lost: number | undefined;
  for (const event of events) {
    const at = time(event.occurred_at);
    if (event.action === "asset.lose") lost ??= at;
    else if (event.action === "asset.recover" && lost !== undefined) {
      excluded.push({ start: lost, end: at });
      lost = undefined;
    } else if (event.action === "asset.retire" || event.action === "asset.dispose") {
      excluded.push({ start: lost ?? at, end });
      return excluded;
    }
  }
  if (lost !== undefined) excluded.push({ start: lost, end });
  return excluded;
}

export function assertReportAccess(actor: Actor, requested?: string) {
  if (actor.role === "admin" || actor.role === "manager") return;
  if (actor.role !== "head" || !actor.departmentId || (requested && requested !== actor.departmentId)) {
    forbidden("You can only report on your own department.");
  }
}

export async function readReport(actor: Actor, metric: Metric, filters: Filters, clock: Clock = systemClock, db = database()): Promise<Report> {
  assertReportAccess(actor, filters.department);
  const now = clock.now();
  const today = localDate(now, actor.timezone);
  const from = filters.from ?? addLocalDays(filters.to ?? today, -29);
  const to = filters.to ?? today;
  const start = Date.parse(dayRange(from, actor.timezone).start);
  const end = Math.min(Date.parse(dayRange(to, actor.timezone).end), now.getTime());
  const asOf = new Date(Math.min(now.getTime(), end - 1));
  const endDate = new Date(end);
  const startDate = new Date(start);
  const dept = actor.role === "head" ? actor.departmentId : filters.department ?? null;
  const base: Report = { metric, filters: { from, to }, columns: [], rows: [], chart: [] };

  return withWorkspace(db, actor.workspaceId, async (tx) => {
    const historicalCatalog = sql`
      SELECT a.id,a.tag,a.acquired_on,
        coalesce(f.changes->>'name',a.name) AS name,
        coalesce((f.changes->>'categoryId')::uuid,a.category_id) AS category_id,
        CASE WHEN f.changes ? 'departmentId' THEN (f.changes->>'departmentId')::uuid ELSE a.home_department_id END AS department_id,
        CASE
          WHEN bk_past.has_key THEN (bk_past.val)::boolean
          WHEN bk_next.has_key THEN (bk_next.val)::boolean
          ELSE a.bookable
        END AS bookable,
        CASE
          WHEN sd_past.has_key THEN (sd_past.val)::date
          WHEN sd_next.has_key THEN (sd_next.val)::date
          ELSE a.service_due_on
        END AS service_due_on,
        CASE
          WHEN rt_past.has_key THEN (rt_past.val)::date
          WHEN rt_next.has_key THEN (rt_next.val)::date
          ELSE a.retire_on
        END AS retire_on,
        CASE
          WHEN lc_past.found THEN lc_past.val
          WHEN lc_next.found THEN lc_next.val
          ELSE a.lifecycle
        END AS lifecycle
      FROM assets a
      LEFT JOIN LATERAL (
        SELECT changes FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id AND e.action IN ('asset.registered','asset.updated')
          AND e.occurred_at <= ${asOf} ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1
      ) f ON true
      LEFT JOIN LATERAL (
        SELECT true AS has_key, e.changes->>'bookable' AS val FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id AND e.action IN ('asset.registered','asset.updated')
          AND e.changes ? 'bookable' AND e.occurred_at <= ${asOf}
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1
      ) bk_past ON true
      LEFT JOIN LATERAL (
        SELECT true AS has_key, e.changes->'before'->>'bookable' AS val FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id AND e.action = 'asset.updated'
          AND e.changes->'before' ? 'bookable' AND e.occurred_at > ${asOf}
        ORDER BY e.occurred_at ASC,e.id ASC LIMIT 1
      ) bk_next ON true
      LEFT JOIN LATERAL (
        SELECT true AS has_key, e.changes->>'serviceDueOn' AS val FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id AND e.action IN ('asset.registered','asset.updated')
          AND e.changes ? 'serviceDueOn' AND e.occurred_at <= ${asOf}
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1
      ) sd_past ON true
      LEFT JOIN LATERAL (
        SELECT true AS has_key, e.changes->'before'->>'serviceDueOn' AS val FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id AND e.action = 'asset.updated'
          AND e.changes->'before' ? 'serviceDueOn' AND e.occurred_at > ${asOf}
        ORDER BY e.occurred_at ASC,e.id ASC LIMIT 1
      ) sd_next ON true
      LEFT JOIN LATERAL (
        SELECT true AS has_key, e.changes->>'retireOn' AS val FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id AND e.action IN ('asset.registered','asset.updated','asset.retire')
          AND e.changes ? 'retireOn' AND e.occurred_at <= ${asOf}
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1
      ) rt_past ON true
      LEFT JOIN LATERAL (
        SELECT true AS has_key,
          CASE WHEN e.action = 'asset.retire' THEN e.changes->>'beforeRetireOn' ELSE e.changes->'before'->>'retireOn' END AS val
        FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id
          AND ((e.action = 'asset.updated' AND e.changes->'before' ? 'retireOn')
            OR (e.action = 'asset.retire' AND e.changes ? 'beforeRetireOn'))
          AND e.occurred_at > ${asOf}
        ORDER BY e.occurred_at ASC,e.id ASC LIMIT 1
      ) rt_next ON true
      LEFT JOIN LATERAL (
        SELECT true AS found, e.changes->>'after' AS val FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id
          AND e.action IN ('asset.lose','asset.recover','asset.retire','asset.dispose')
          AND e.occurred_at <= ${asOf}
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1
      ) lc_past ON true
      LEFT JOIN LATERAL (
        SELECT true AS found, e.changes->>'before' AS val FROM events e
        WHERE e.entity_type = 'asset' AND e.entity_id = a.id
          AND e.action IN ('asset.lose','asset.recover','asset.retire','asset.dispose')
          AND e.occurred_at > ${asOf}
        ORDER BY e.occurred_at ASC,e.id ASC LIMIT 1
      ) lc_next ON true
      WHERE (${filters.resource ?? null}::uuid IS NULL OR a.id = ${filters.resource ?? null})
    `;
    const candidates = sql`
      WITH catalog AS (${historicalCatalog})
      SELECT a.*,coalesce(l.name,c.name) AS category FROM catalog a
      JOIN categories c ON c.id = a.category_id
      LEFT JOIN LATERAL (SELECT name FROM label_history WHERE category_id = a.category_id AND effective_at <= ${asOf}
        ORDER BY effective_at DESC,id LIMIT 1) l ON true
      WHERE (${filters.category ?? null}::uuid IS NULL OR a.category_id = ${filters.category ?? null})
      AND (${dept}::uuid IS NULL OR a.department_id = ${dept}
        OR EXISTS (SELECT h.id FROM assignments x JOIN assignment_department_history h ON h.assignment_id = x.id
          WHERE x.asset_id = a.id AND h.department_id = ${dept} AND h.starts_at < ${endDate} AND (h.ends_at IS NULL OR h.ends_at > ${startDate}))
        OR EXISTS (SELECT b.id FROM bookings b WHERE b.asset_id = a.id AND b.department_id = ${dept}
          AND b.cancelled_at IS NULL AND b.starts_at < ${endDate} AND b.ends_at > ${startDate}))
    `;

    if (metric === "allocation") {
      base.columns = ["Department","Allocated assets"];
      if (end <= start) return base;
      const { rows } = await tx.execute<{ name: string; count: number }>(sql`
        WITH visible AS (${candidates})
        SELECT coalesce(l.name,h.department_label,'Unassigned') AS name,count(*)::int AS count
        FROM assignments x JOIN visible a ON a.id = x.asset_id
        JOIN assignment_department_history h ON h.assignment_id = x.id
        LEFT JOIN LATERAL (SELECT name FROM label_history WHERE department_id = h.department_id AND effective_at <= ${asOf}
          ORDER BY effective_at DESC,id LIMIT 1) l ON true
        WHERE h.starts_at <= ${asOf} AND (h.ends_at IS NULL OR h.ends_at > ${asOf})
          AND (${dept}::uuid IS NULL OR h.department_id = ${dept})
        GROUP BY 1 ORDER BY 2 DESC,1
      `);
      return { ...base, rows: rows.map(({ name, count }) => [name,count]), chart: rows.map(({ name, count }) => ({ name,value: count })) };
    }

    const { rows: assets } = await tx.execute<Asset>(sql`${candidates} ORDER BY tag,id`);
    if (metric === "deadlines") {
      base.columns = ["Tag","Asset","Schedule","Due date","Status"];
      if (end <= start) return base;
      const reference = localDate(asOf, actor.timezone);
      for (const asset of assets) {
        if (asset.acquired_on > reference) continue;
        if (asset.lifecycle === "disposed" || asset.lifecycle === "retired") continue;
        for (const [label,due,days] of [["Service",asset.service_due_on,14],["Retirement",asset.retire_on,90]] as const) {
          if (!due || due <= addLocalDays(reference, days)) {
            base.rows.push([asset.tag,asset.name,label,due,!due ? "Missing date" : due < reference ? "Overdue" : "Upcoming"]);
          }
        }
      }
      base.chart = ["Overdue","Upcoming","Missing date"].map((name) => ({ name, value: base.rows.filter((row) => row[4] === name).length }));
      if (base.rows.length) {
        const distinctAssets = new Set(base.rows.map((row) => row[0])).size;
        base.note = `${distinctAssets} distinct ${distinctAssets === 1 ? "asset" : "assets"} across ${base.rows.length} ${base.rows.length === 1 ? "schedule" : "schedules"} as recorded on ${reference}.`;
      }
      return base;
    }

    const { rows: repairs } = await tx.execute<Span>(sql`
      WITH visible AS (${candidates})
      SELECT r.asset_id,r.approved_at AS starts_at,r.resolved_at AS ends_at FROM repairs r
      JOIN visible a ON a.id = r.asset_id WHERE r.approved_at < ${endDate}
    `);
    const repairByAsset = group(repairs);
    if (metric === "repairs") {
      base.columns = ["Tag","Asset","Category","Approvals"];
      const totals = new Map<string,number>();
      for (const asset of assets) {
        const amount = (repairByAsset.get(asset.id) ?? []).filter((item) => time(item.starts_at) >= start).length;
        if (!amount) continue;
        base.rows.push([asset.tag,asset.name,asset.category,amount]);
        totals.set(asset.category, (totals.get(asset.category) ?? 0) + amount);
      }
      base.chart = [...totals.entries()].map(([name, value]) => ({ name,value })).sort((a,b) => b.value - a.value);
      return base;
    }

    const { rows: bookings } = await tx.execute<Span>(sql`
      WITH visible AS (${candidates})
      SELECT b.asset_id,b.starts_at,b.ends_at FROM bookings b JOIN visible a ON a.id = b.asset_id
      WHERE b.cancelled_at IS NULL AND b.starts_at < ${endDate} AND (${dept}::uuid IS NULL OR a.department_id = ${dept} OR b.department_id = ${dept})
    `);
    if (metric === "heatmap") {
      base.columns = ["Local weekday","Local hour","Booked minutes"];
      const counts = bookedMinutes(bookings.map((item) => ({ start: time(item.starts_at), end: time(item.ends_at!) })), { start,end }, actor.timezone);
      if (counts.some(Boolean)) base.rows = counts.map((value, index) =>
        [weekdays[Math.floor(index / 24)],String(index % 24).padStart(2,"0") + ":00",value]);
      return base;
    }

    base.columns = metric === "utilization" ? ["Tag","Asset","Category","Mode","Occupied hours","Eligible hours","Utilization (%)"]
      : ["Rank","Tag","Asset","Mode","Occupied hours","Last use","Idle status"];
    if (end <= start) return base;
    const { rows: custody } = await tx.execute<Span>(sql`
      WITH visible AS (${candidates})
      SELECT x.asset_id,h.starts_at,h.ends_at FROM assignments x JOIN visible a ON a.id = x.asset_id
      JOIN assignment_department_history h ON h.assignment_id = x.id
      WHERE h.starts_at < ${endDate} AND (${dept}::uuid IS NULL OR h.department_id = ${dept})
    `);
    const { rows: lifecycle } = await tx.execute<Lifecycle>(sql`
      WITH visible AS (${candidates})
      SELECT e.entity_id AS asset_id,e.action,e.occurred_at FROM events e JOIN visible a ON a.id = e.entity_id
      WHERE e.entity_type = 'asset' AND e.action IN ('asset.lose','asset.recover','asset.retire','asset.dispose')
        AND e.occurred_at < ${endDate} ORDER BY e.occurred_at,e.id
    `);
    const lifetime = group([...bookings,...custody]);
    const lifecycleByAsset = group(lifecycle);
    const totals = new Map<string,{ eligible: number; occupied: number }>();
    const trendSeries: TrendAssetSeries[] = [];
    const ranked = [];
    const span = (item: Span) => ({ start: time(item.starts_at), end: item.ends_at ? time(item.ends_at) : end });
    for (const asset of assets) {
      const acquisition = Date.parse(dayRange(asset.acquired_on, actor.timezone).start);
      const removed = [...(repairByAsset.get(asset.id) ?? []).map(span), ...excludedByLifecycle(lifecycleByAsset.get(asset.id) ?? [],end)];
      const occupancy = (lifetime.get(asset.id) ?? []).map(span);
      const window = measure({ start: Math.max(start,acquisition),end }, removed, occupancy);
      const mode = asset.bookable ? "Shared resource" : "Custody proxy";
      if (metric === "utilization") {
        base.rows.push([asset.tag,asset.name,asset.category,mode,hours(window.occupiedMs),hours(window.eligibleMs),window.percentage]);
        const total = totals.get(mode) ?? { eligible: 0,occupied: 0 };
        totals.set(mode,{ eligible: total.eligible + window.eligibleMs,occupied: total.occupied + window.occupiedMs });
        trendSeries.push({ acquiredAt: acquisition, removed, occupancy, bookable: asset.bookable });
      } else {
        const historical = measure({ start: acquisition,end },removed,occupancy);
        const idle = measure({ start: historical.lastUse ?? acquisition,end },removed,[]).eligibleMs >= 30 * 24 * 3_600_000;
        ranked.push({ tag: asset.tag,name: asset.name, mode, occupied: window.occupiedMs, last: historical.lastUse, idle });
      }
    }
    if (metric === "utilization") {
      base.chart = [...totals.entries()].flatMap(([name,{ eligible,occupied }]) => eligible ? [{ name,value: Number((occupied / eligible * 100).toFixed(2)) }] : []);
      base.trend = utilizationTrend(utilizationBuckets(from, to, actor.timezone, end), trendSeries);
    } else {
      ranked.sort((a,b) => b.occupied - a.occupied || a.tag.localeCompare(b.tag));
      base.rows = ranked.map((row,index) => [index+1,row.tag,row.name,row.mode,hours(row.occupied),
        row.last === null ? "Never used" : new Date(row.last).toISOString(),row.idle ? "Idle" : "Within 30 eligible days"]);
      base.chart = ranked.slice(0,8).map(({ tag,occupied }) => ({ name: tag, value: hours(occupied) }));
    }
    return base;
  });
}
