import { z } from "zod";
import type { FieldDefinition } from "@/features/organization/schema";

export const conditions = ["excellent", "good", "fair", "damaged"] as const;
export const assetStates = ["Available","Allocated","Reserved","Under Maintenance","Lost","Retired","Disposed"] as const;
const condition = z.enum(conditions);
const nullableDate = z.iso.date().nullable().default(null);
const text = (maximum: number) => z.string().trim().min(1).max(maximum);
const attribute = z.union([z.string().max(500), z.number(), z.boolean()]);

export const assetForm = z.strictObject({
  name: text(120),
  serial: z.string().trim().max(100).transform((value) => value || null).nullable().default(null),
  categoryId: z.uuid(),
  departmentId: z.uuid().nullable().default(null),
  location: text(120),
  condition,
  acquiredOn: z.iso.date(),
  bookable: z.boolean(),
  costMinor: z.number().int().nonnegative().max(999999999999).nullable().default(null),
  serviceDueOn: nullableDate,
  retireOn: nullableDate,
  fields: z.record(z.string(), attribute).default({}),
});
export const assetPatch = assetForm.extend({ expectedVersion: z.number().int().positive() });
export const lifecycleForm = z.strictObject({
  action: z.enum(["lose","recover","retire","dispose"]),
  reason: text(1000),
  evidence: z.string().trim().min(3).max(1000).nullable().default(null),
  date: nullableDate,
  confirm: z.boolean().default(false),
  expectedVersion: z.number().int().positive(),
});

export const assetFilters = z.object({
  q: z.string().trim().max(160).optional(),
  category: z.uuid().optional(),
  department: z.uuid().optional(),
  location: z.string().trim().max(120).optional(),
  status: z.enum(assetStates).optional(),
  sort: z.enum(["tag","name"]).default("tag"),
  cursor: z.string().max(700).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const orderCursor = z.strictObject({ label: z.string().max(200), id: z.uuid() });
export type AssetFilters = z.infer<typeof assetFilters>;

export function validateCustomValues(definitions: FieldDefinition[], fields: Record<string, string | number | boolean>) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of definitions) {
    const schema = {
      text: text(500),
      number: z.number(),
      boolean: z.boolean(),
      date: z.iso.date(),
      select: z.string().refine((value) => field.choices.includes(value), `Choose a value for ${field.label}.`),
    }[field.type];
    shape[field.key] = field.required ? schema : schema.optional();
  }
  return z.strictObject(shape).safeParse(fields);
}
