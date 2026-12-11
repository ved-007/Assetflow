import { mutationActor, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";
import { lifecycleForm } from "@/features/assets/schema";
import { transitionAsset } from "@/features/assets/service";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await transitionAsset(await mutationActor(request), recordId((await context.params).id), await parseBody(request, lifecycleForm))));
}
