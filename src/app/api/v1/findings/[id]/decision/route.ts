import { findingSchema } from "@/features/audits/schema";
import { decideFinding } from "@/features/audits/service";
import { mutationActor, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await decideFinding(await mutationActor(request), recordId((await context.params).id), await parseBody(request, findingSchema))));
}
