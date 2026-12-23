import { inbox, inboxFilter } from "@/features/inbox/queries";
import { requireApiActor } from "@/server/auth/actor";
import { privateRead } from "@/server/auth/requests";
import { handle } from "@/server/http";

export function GET(request: Request) {
  return handle(async () => {
    const params = new URL(request.url).searchParams;
    const limitParam = params.get("limit");
    const parsedLimit = limitParam ? Number(limitParam) : undefined;
    return Response.json(await inbox(await requireApiActor(), inboxFilter(params.get("filter") ?? undefined), {
      cursor: params.get("cursor") ?? undefined,
      limit: parsedLimit && Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 100 ? parsedLimit : undefined,
    }), privateRead);
  });
}
