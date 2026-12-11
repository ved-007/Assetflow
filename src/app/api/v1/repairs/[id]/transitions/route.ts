import { repairTransition } from "@/features/maintenance/schema";
import { updateRepair } from "@/features/maintenance/service";
import { mutationActor, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await updateRepair(await mutationActor(request), recordId((await context.params).id), await parseBody(request, repairTransition))));
}
