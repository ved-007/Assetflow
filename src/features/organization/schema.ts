import { z } from "zod";

const title = z.string().trim().min(2).max(100);
const version = z.number().int().positive();
const optionalReference = z.uuid().nullable().default(null);

export const fieldDefinition = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
  label: title,
  type: z.enum(["text", "number", "boolean", "date", "select"]),
  required: z.boolean().default(false),
  choices: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
}).refine(
  (definition) => definition.type === "select"
    ? definition.choices.length > 0 && new Set(definition.choices).size === definition.choices.length
    : definition.choices.length === 0,
  "Select fields require distinct choices. Other fields do not use choices.",
);

const definitions = z.array(fieldDefinition).max(20).default([])
  .refine((fields) => new Set(fields.map((field) => field.key)).size === fields.length, "Field keys must be unique.");

export const departmentForm = z.strictObject({
  name: title,
  parentId: optionalReference,
  headId: optionalReference,
  active: z.boolean().default(true),
});
export const categoryForm = z.strictObject({ name: title, definitions, active: z.boolean().default(true) });
export const memberForm = z.strictObject({
  displayName: title,
  departmentId: optionalReference,
  role: z.enum(["employee", "head", "manager", "admin"]),
  active: z.boolean(),
  expectedVersion: version,
  appointHead: z.boolean().default(false),
  previousHeadId: optionalReference,
  confirmRoleChange: z.boolean().default(false),
});
export const memberCreate = z.strictObject({ email: z.email(), departmentId: optionalReference });
export const departmentPatch = departmentForm.extend({ expectedVersion: version });
export const categoryPatch = categoryForm.extend({ expectedVersion: version });

export type FieldDefinition = z.infer<typeof fieldDefinition>;
