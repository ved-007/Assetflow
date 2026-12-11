import { z } from "zod";

const time = z.iso.datetime({ offset: true });
const positiveVersion = z.number().int().positive();
const timeRange = {
  startsAt: time,
  endsAt: time,
};
const ordered = (value: { startsAt: string; endsAt: string }) =>
  Date.parse(value.endsAt) > Date.parse(value.startsAt);

export const reserveSchema = z.strictObject({
  assetId: z.uuid(),
  departmentId: z.uuid().nullable().default(null),
  ...timeRange,
}).refine(ordered, "The booking must end after it starts.");
export const moveSchema = z.strictObject({ ...timeRange, expectedVersion: positiveVersion })
  .refine(ordered, "The booking must end after it starts.");
export const cancelSchema = z.strictObject({
  expectedVersion: positiveVersion, reason: z.string().trim().min(3).max(1000),
});
export const calendarFilters = z.object({
  asset: z.uuid().optional(),
  date: z.iso.date().optional(),
  view: z.enum(["day","week"]).default("day"),
  active: z.enum(["1"]).optional(),
});
