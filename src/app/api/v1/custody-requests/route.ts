import { requestCustody } from "@/features/custody/service";
import { requestSchema } from "@/features/custody/schema";
import { custodyData } from "@/features/custody/queries";
import { requireApiActor } from "@/server/auth/actor";
import { mutationActor, privateRead, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function GET(request: Request) {
  return handle(async () => {
    const actor = await requireApiActor();
    const item = new URL(request.url).searchParams.get("item");
    return Response.json(await custodyData(actor, { item: item ? recordId(item) : undefined }), privateRead);
  });
}

export function POST(request: Request) {
  return handle(async () => Response.json(await requestCustody(await mutationActor(request), await parseBody(request, requestSchema)), { status: 201 }));
}
