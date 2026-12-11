import { schedule } from "@/features/bookings/queries";
import { calendarFilters, reserveSchema } from "@/features/bookings/schema";
import { reserve } from "@/features/bookings/service";
import { requireApiActor } from "@/server/auth/actor";
import { mutationActor, privateRead } from "@/server/auth/requests";
import { handle, HttpError, parseBody } from "@/server/http";

export function GET(request: Request) {
  return handle(async () => {
    const actor = await requireApiActor();
    const filters = calendarFilters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!filters.success) throw new HttpError(422, "INVALID_INPUT", "Check the schedule filters.");
    return Response.json(await schedule(actor, filters.data), privateRead);
  });
}

export function POST(request: Request) {
  return handle(async () => Response.json(await reserve(await mutationActor(request), await parseBody(request, reserveSchema)), { status: 201 }));
}
