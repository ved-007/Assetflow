import { allocate } from "@/features/custody/service";
import { allocationSchema } from "@/features/custody/schema";
import { mutationActor } from "@/server/auth/requests";
import { handle, parseBody } from "@/server/http";

export function POST(request: Request) {
  return handle(async () => Response.json(await allocate(await mutationActor(request), await parseBody(request, allocationSchema)), { status: 201 }));
}
