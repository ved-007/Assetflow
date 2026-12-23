import { z } from "zod";
import { audits } from "@/features/audits/queries";
import { scheduleAudit } from "@/features/audits/service";
import { cycleSchema } from "@/features/audits/schema";
import { requireApiActor } from "@/server/auth/actor";
import { mutationActor, privateRead } from "@/server/auth/requests";
import { handle, HttpError, parseBody } from "@/server/http";

const listQuery = z.object({
  cursor: z.string().max(700).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export function GET(request: Request) {
  return handle(async () => {
    const params = Object.fromEntries(Array.from(new URL(request.url).searchParams.entries()).filter(([, value]) => value !== ""));
    const input = listQuery.safeParse(params);
    if (!input.success) throw new HttpError(422, "INVALID_INPUT", "Check the audit filters.");
    return Response.json(await audits(await requireApiActor(), input.data), privateRead);
  });
}

export function POST(request: Request) {
  return handle(async () => Response.json(await scheduleAudit(await mutationActor(request), await parseBody(request, cycleSchema)), { status: 201 }));
}
