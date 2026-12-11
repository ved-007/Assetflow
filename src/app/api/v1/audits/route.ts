import { audits } from "@/features/audits/queries";
import { scheduleAudit } from "@/features/audits/service";
import { cycleSchema } from "@/features/audits/schema";
import { requireApiActor } from "@/server/auth/actor";
import { mutationActor, privateRead } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function GET() {
  return handle(async () => Response.json(await audits(await requireApiActor()), privateRead));
}

export function POST(request: Request) {
  return handle(async () => Response.json(await scheduleAudit(await mutationActor(request), await parseBody(request, cycleSchema)), { status: 201 }));
}
