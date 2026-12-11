import { auditDetail } from "@/features/audits/queries";
import { requireApiActor } from "@/server/auth/actor";
import { privateRead, recordId } from "@/server/auth/requests";
import { missing } from "@/server/db/commands";
import { handle } from "@/server/http";

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireApiActor();
    const audit = await auditDetail(actor, recordId((await context.params).id));
    if (!audit) missing("audit");
    return Response.json(audit, privateRead);
  });
}
