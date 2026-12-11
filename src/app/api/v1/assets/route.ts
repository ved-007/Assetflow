import { requireApiActor } from "@/server/auth/actor";
import { mutationActor, privateRead } from "@/server/auth/requests";
import { handle, HttpError, parseBody } from "@/server/http";
import { listAssets } from "@/features/assets/queries";
import { assetFilters, assetForm } from "@/features/assets/schema";
import { saveAsset } from "@/features/assets/service";

export function GET(request: Request) {
  return handle(async () => {
    const actor = await requireApiActor();
    const filters = assetFilters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!filters.success) throw new HttpError(422, "INVALID_INPUT", "Check your asset filters.");
    return Response.json(await listAssets(actor, filters.data), privateRead);
  });
}

export function POST(request: Request) {
  return handle(async () => Response.json(await saveAsset(await mutationActor(request), await parseBody(request, assetForm)), { status: 201 }));
}
