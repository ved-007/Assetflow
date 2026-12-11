import { z } from "zod";
import { maintenanceData } from "@/features/maintenance/queries";
import { reportSchema, repairStates } from "@/features/maintenance/schema";
import { reportRepair } from "@/features/maintenance/service";
import { requireApiActor } from "@/server/auth/actor";
import { mutationActor, privateRead } from "@/server/auth/requests";
import { handle, HttpError, parseBody } from "@/server/http";

const query = z.object({ repair: z.uuid().optional(), asset: z.uuid().optional(), state: z.enum(repairStates).optional() });

export function GET(request: Request) {
  return handle(async () => {
    const actor = await requireApiActor();
    const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!input.success) throw new HttpError(422, "INVALID_INPUT", "Check the maintenance filters.");
    return Response.json(await maintenanceData(actor, input.data), privateRead);
  });
}

export function POST(request: Request) {
  return handle(async () => Response.json(await reportRepair(await mutationActor(request), await parseBody(request, reportSchema)), { status: 201 }));
}
