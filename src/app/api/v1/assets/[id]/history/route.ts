import { requireApiActor } from "@/server/auth/actor";
import { privateRead, recordId } from "@/server/auth/requests";
import { handle } from "@/server/http";
import { missing } from "@/server/db/commands";
import { getAsset } from "@/features/assets/queries";

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireApiActor();
    const result = await getAsset(actor, recordId((await context.params).id));
    if (!result) missing("asset");
    return Response.json({ rows: result.history }, privateRead);
  });
}
