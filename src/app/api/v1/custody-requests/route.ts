import { requestCustody } from "@/features/custody/service";
import { requestSchema } from "@/features/custody/schema";
import { custodyData } from "@/features/custody/queries";
import { requireApiActor } from "@/server/auth/actor";
import { mutationActor, privateRead, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function GET(request: Request) {
  return handle(async () => {
    const actor = await requireApiActor();
    const params = new URL(request.url).searchParams;
    const item = params.get("item");
    const limitParam = params.get("limit");
    const parsedLimit = limitParam ? Number(limitParam) : undefined;
    return Response.json(await custodyData(actor, {
      item: item ? recordId(item) : undefined,
      assetQ: params.get("assetQ") ?? undefined,
      requestCursor: params.get("requestCursor") ?? undefined,
      returnsCursor: params.get("returnsCursor") ?? undefined,
      limit: parsedLimit && Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 100 ? parsedLimit : undefined,
    }), privateRead);
  });
}

export function POST(request: Request) {
  return handle(async () => Response.json(await requestCustody(await mutationActor(request), await parseBody(request, requestSchema)), { status: 201 }));
}
