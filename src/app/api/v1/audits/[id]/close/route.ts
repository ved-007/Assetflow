import { closeSchema } from "@/features/audits/schema";
import { closeAudit } from "@/features/audits/service";
import { mutationActor, recordId } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await closeAudit(await mutationActor(request), recordId((await context.params).id), (await parseBody(request, closeSchema)).expectedVersion)));
}
