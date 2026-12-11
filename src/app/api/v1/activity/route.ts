import { activityFilters, activityLog } from "@/features/inbox/activity";
import { requireApiActor } from "@/server/auth/actor";
import { privateRead } from "@/server/auth/requests";
import { handle, HttpError } from "@/server/http";

export function GET(request: Request) {
  return handle(async () => {
    const actor = await requireApiActor();
    const filters = activityFilters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!filters.success) throw new HttpError(422,"INVALID_INPUT","Check the activity filters.");
    return Response.json(await activityLog(actor,filters.data),privateRead);
  });
}
