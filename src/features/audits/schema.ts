import { z } from "zod";

const reason = z.string().trim().min(3).max(1500);
const notes = z.string().trim().max(2000).nullable().default(null);
const expectedVersion = z.number().int().positive();
export const cycleSchema = z.strictObject({
  name: z.string().trim().min(3).max(120),
  departmentId: z.uuid().nullable().default(null),
  location: z.string().trim().min(1).max(120).nullable().default(null),
  opensOn: z.iso.date(),
  closesOn: z.iso.date(),
  auditors: z.array(z.uuid()).min(1).max(25),
}).refine((item) => Boolean(item.departmentId) !== Boolean(item.location), "Choose a department or location.")
  .refine((item) => item.closesOn >= item.opensOn, "The final audit date must follow the opening date.")
  .refine((item) => new Set(item.auditors).size === item.auditors.length, "Choose each auditor once.");

export const observations = ["verified","missing","damaged"] as const;
export const observationSchema = z.strictObject({
  observed: z.enum(observations),
  observedLocation: z.string().trim().min(1).max(120).nullable().default(null),
  notes, attachmentId: z.uuid().nullable().default(null), expectedVersion,
}).refine((item) => item.observed === "verified" || Boolean(item.notes), "Describe the discrepancy in the notes.")
  .refine((item) => item.observed === "missing" || Boolean(item.observedLocation), "Enter the observed location.");

export const findingSchema = z.strictObject({
  decision: z.enum(["confirmed","dismissed"]), reason, expectedVersion,
});
export const replaceSchema = z.strictObject({ from: z.uuid(), to: z.uuid(), expectedVersion });
export const closeSchema = z.strictObject({ expectedVersion });
export const correctionSchema = z.strictObject({ reason, expectedVersion });
