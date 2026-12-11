import { observationSchema } from "@/features/audits/schema";
import { observeItem } from "@/features/audits/service";
import { mutationActor, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function PUT(request: Request, context: { params: Promise<{ id: string; assetId: string }> }) {
  return handle(async () => {
    const options = await mutationActor(request);
    const { id, assetId } = await context.params;
    return Response.json(await observeItem(options, recordId(id), recordId(assetId), await parseBody(request, observationSchema)));
  });
}
