import { decideCustody } from "@/features/custody/service";
import { decisionSchema } from "@/features/custody/schema";
import { mutationActor, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await decideCustody(await mutationActor(request), recordId((await context.params).id), await parseBody(request, decisionSchema))));
}
