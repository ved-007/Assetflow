import { cancelSchema } from "@/features/bookings/schema";
import { cancelBooking } from "@/features/bookings/service";
import { mutationActor, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await cancelBooking(await mutationActor(request), recordId((await context.params).id), await parseBody(request, cancelSchema))));
}
