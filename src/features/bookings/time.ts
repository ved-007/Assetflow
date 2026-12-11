import { Temporal } from "@js-temporal/polyfill";

export function dayRange(date: string, timezone: string, days = 1) {
  const day = Temporal.PlainDate.from(date);
  return {
    start: day.toZonedDateTime(timezone).toInstant().toString(),
    end: day.add({ days }).toZonedDateTime(timezone).toInstant().toString(),
  };
}

export function localTime(instant: string, timezone: string) {
  const value = Temporal.Instant.from(instant).toZonedDateTimeISO(timezone);
  return {
    date: value.toPlainDate().toString(),
    time: value.toPlainTime().toString({ smallestUnit: "minute" }),
    offset: value.offset,
  };
}

export function localInstants(date: string, time: string, timezone: string) {
  const plain = Temporal.PlainDateTime.from(`${date}T${time}`);
  const earlier = plain.toZonedDateTime(timezone, { disambiguation: "earlier" });
  const later = plain.toZonedDateTime(timezone, { disambiguation: "later" });
  if (!earlier.toPlainDateTime().equals(plain) || !later.toPlainDateTime().equals(plain)) return [];
  const result = (value: Temporal.ZonedDateTime) => ({
    offset: value.offset,
    instant: value.toString({ timeZoneName: "never", smallestUnit: "second" }),
  });
  return earlier.equals(later) ? [result(earlier)] : [result(earlier), result(later)];
}

export type Busy = { start: string; end: string };

export function nextFree(start: string, durationMs: number, occupied: Busy[]) {
  let cursor = Date.parse(start);
  for (const slot of occupied) {
    const lower = Date.parse(slot.start);
    const upper = Date.parse(slot.end);
    if (upper <= cursor) continue;
    if (lower >= cursor + durationMs) break;
    cursor = Math.max(cursor, upper);
  }
  return { start: new Date(cursor).toISOString(), end: new Date(cursor + durationMs).toISOString() };
}
