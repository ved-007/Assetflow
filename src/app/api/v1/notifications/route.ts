import { inbox, inboxFilter } from "@/features/inbox/queries";
import { requireApiActor } from "@/server/auth/actor";
import { privateRead } from "@/server/auth/requests";
import { handle } from "@/server/http";

export function GET(request: Request) {
  return handle(async () => Response.json(await inbox(await requireApiActor(), inboxFilter(new URL(request.url).searchParams.get("filter") ?? undefined)), privateRead));
}
