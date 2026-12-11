import { previewImpact } from "@/features/maintenance/queries";
import { requireApiActor } from "@/server/auth/actor";
import { privateRead, recordId } from "@/server/auth/requests";
import { handle } from "@/server/http";

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await previewImpact(await requireApiActor(), recordId((await context.params).id)), privateRead));
}
