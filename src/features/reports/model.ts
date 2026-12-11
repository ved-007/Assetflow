import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

export const reportMetrics = {
  utilization: { title: "How much eligible time is occupied?", unit: "% of eligible hours" },
  usage: { title: "Which assets are used most or have become idle?", unit: "occupied hours" },
  repairs: { title: "Which assets and categories need the most repairs?", unit: "approved repairs" },
  deadlines: { title: "Which assets need service or retirement review?", unit: "assets" },
  allocation: { title: "Which departments hold equipment?", unit: "allocated assets" },
  heatmap: { title: "When are shared resources busiest?", unit: "booked minutes" },
} as const;

export type Metric = keyof typeof reportMetrics;
export const metrics = Object.keys(reportMetrics) as [Metric, ...Metric[]];
export const reportFilters = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  category: z.uuid().optional(),
  department: z.uuid().optional(),
  resource: z.uuid().optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, "Start date must precede the end date.");

export type Filters = z.infer<typeof reportFilters>;
export type Cell = string | number | null;
export type Report = {
  metric: Metric;
  filters: { from: string; to: string };
  columns: string[];
  rows: Cell[][];
  chart: { name: string; value: number }[];
};

export type Interval = { start: number; end: number };
const hour = 3_600_000;
export const hours = (milliseconds: number) => Number((milliseconds / hour).toFixed(2));

export function mergeIntervals(input: Interval[]): Interval[] {
  const output: Interval[] = [];
  for (const interval of input.filter(({ start, end }) => start < end).sort((a, b) => a.start - b.start)) {
    const last = output.at(-1);
    if (last && last.end >= interval.start) last.end = Math.max(last.end, interval.end);
    else output.push({ ...interval });
  }
  return output;
}

export function intersection(left: Interval, right: Interval): Interval | null {
  const start = Math.max(left.start, right.start);
  const end = Math.min(left.end, right.end);
  return start < end ? { start, end } : null;
}

export function eligibleIntervals(window: Interval, removed: Interval[]) {
  const eligible: Interval[] = [];
  let cursor = window.start;
  for (const interval of mergeIntervals(removed)) {
    const clipped = intersection(window, interval);
    if (!clipped) continue;
    if (cursor < clipped.start) eligible.push({ start: cursor, end: clipped.start });
    cursor = clipped.end;
  }
  if (cursor < window.end) eligible.push({ start: cursor, end: window.end });
  return eligible;
}

export function measure(window: Interval, excluded: Interval[], usage: Interval[]) {
  const eligible = eligibleIntervals(window, excluded);
  const occupied: Interval[] = [];
  const merged = mergeIntervals(usage);
  let index = 0;
  for (const interval of eligible) {
    while (index < merged.length && merged[index].end <= interval.start) index++;
    for (let i = index; i < merged.length && merged[i].start < interval.end; i++) {
      const clipped = intersection(interval, merged[i]);
      if (clipped) occupied.push(clipped);
    }
  }
  const duration = (items: Interval[]) => items.reduce((sum, interval) => sum + interval.end - interval.start, 0);
  const eligibleMs = duration(eligible);
  const occupiedMs = duration(occupied);
  return { eligibleMs, occupiedMs, percentage: eligibleMs ? Number((occupiedMs / eligibleMs * 100).toFixed(2)) : null,
    lastUse: occupied.at(-1)?.end ?? null };
}

export const weekdays = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];

export function bookedMinutes(bookings: Interval[], range: Interval, timezone: string) {
  const minutes = Array<number>(168).fill(0);
  for (const booking of bookings) {
    const clipped = intersection(range, booking);
    if (!clipped) continue;
    let cursor = clipped.start;
    while (cursor < clipped.end) {
      const local = Temporal.Instant.fromEpochMilliseconds(cursor).toZonedDateTimeISO(timezone);
      const sinceHour = (local.minute * 60 + local.second) * 1000 + local.millisecond;
      const transition = local.getTimeZoneTransition("next")?.epochMilliseconds ?? Infinity;
      const next = Math.min(cursor + hour - sinceHour, transition, clipped.end);
      minutes[(local.dayOfWeek - 1) * 24 + local.hour] += (next - cursor) / 60_000;
      cursor = next;
    }
  }
  return minutes.map((value) => Number(value.toFixed(2)));
}
