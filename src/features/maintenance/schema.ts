import { z } from "zod";
import { conditions } from "@/features/assets/schema";

export const priorities = ["low","normal","high","urgent"] as const;
export const repairStates = ["pending","approved","assigned","in_progress","resolved","rejected"] as const;
export const repairLabels = { pending: "Pending", approved: "Approved", assigned: "Technician assigned",
  in_progress: "In progress", resolved: "Resolved", rejected: "Rejected" } as const;

export const reportSchema = z.strictObject({
  assetId: z.uuid(),
  description: z.string().trim().min(5).max(2000),
  priority: z.enum(priorities),
  attachmentId: z.uuid().nullable().default(null),
});
const expectedVersion = z.number().int().positive();

export const repairTransition = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("approve"), expectedVersion,
    confirmed: z.boolean().default(false),
    affected: z.array(z.strictObject({ id: z.uuid(), version: expectedVersion })).max(1000).default([]) }),
  z.strictObject({ action: z.literal("reject"), expectedVersion, reason: z.string().trim().min(3).max(1000) }),
  z.strictObject({ action: z.literal("assign"), expectedVersion, technicianId: z.uuid() }),
  z.strictObject({ action: z.literal("start"), expectedVersion }),
  z.strictObject({ action: z.literal("resolve"), expectedVersion, resolution: z.string().trim().min(5).max(2000), condition: z.enum(conditions),
    nextServiceOn: z.iso.date().nullable().default(null) }),
]);
