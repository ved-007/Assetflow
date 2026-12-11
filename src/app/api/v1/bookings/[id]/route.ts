import { moveSchema } from "@/features/bookings/schema";
import { reschedule } from "@/features/bookings/service";
import { mutationActor, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await reschedule(await mutationActor(request), recordId((await context.params).id), await parseBody(request, moveSchema))));
}
