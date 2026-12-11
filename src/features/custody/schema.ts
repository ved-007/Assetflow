import { z } from "zod";
import { conditions } from "@/features/assets/schema";

const optionalId = z.uuid().nullable().default(null);
const reason = z.string().trim().min(3).max(1000);
const target = {
  assetId: z.uuid(),
  targetMemberId: optionalId,
  targetDepartmentId: optionalId,
  dueOn: z.iso.date().nullable().default(null),
  reason,
  expectedVersion: z.number().int().positive(),
};
const oneTarget = (item: { targetMemberId: string | null; targetDepartmentId: string | null }) =>
  Number(Boolean(item.targetMemberId)) + Number(Boolean(item.targetDepartmentId)) === 1;

export const allocationSchema = z.strictObject(target).refine(oneTarget, "Choose one employee or department.");
export const requestSchema = z.strictObject({
  ...target,
  type: z.enum(["allocation","transfer","return"]),
  sourceAssignmentId: optionalId,
}).superRefine((item, context) => {
  if ((item.type === "allocation") !== (item.sourceAssignmentId === null)) {
    context.addIssue({ code: "custom", message: "Review the current assignment before requesting custody.", path: ["sourceAssignmentId"] });
  }
  if (item.type === "return" ? Boolean(item.targetDepartmentId || item.targetMemberId || item.dueOn) : !oneTarget(item)) {
    context.addIssue({ code: "custom", message: "Check the recipient for this request.", path: ["targetMemberId"] });
  }
});
export const decisionSchema = z.strictObject({
  decision: z.enum(["approve","reject"]),
  reason: z.string().trim().max(1000).nullable().default(null),
  condition: z.enum(conditions).nullable().default(null),
  notes: z.string().trim().max(1500).nullable().default(null),
  expectedVersion: z.number().int().positive(),
}).refine((item) => item.decision !== "reject" || Boolean(item.reason && item.reason.length >= 3), "Enter a rejection reason.");
