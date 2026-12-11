import { requireApiActor } from "@/server/auth/actor";
import { mutationActor, privateRead, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";
import { missing } from "@/server/db/commands";
import { getAsset } from "@/features/assets/queries";
import { assetPatch } from "@/features/assets/schema";
import { saveAsset } from "@/features/assets/service";

type Context = { params: Promise<{ id: string }> };

export function GET(_request: Request, context: Context) {
  return handle(async () => {
    const actor = await requireApiActor();
    const result = await getAsset(actor, recordId((await context.params).id));
    if (!result) missing("asset");
    return Response.json(result, privateRead);
  });
}

export function PATCH(request: Request, context: Context) {
  return handle(async () => Response.json(await saveAsset(await mutationActor(request), await parseBody(request, assetPatch), recordId((await context.params).id))));
}
