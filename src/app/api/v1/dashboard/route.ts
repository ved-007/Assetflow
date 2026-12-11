import { operationalDashboard } from "@/features/custody/dashboard";
import { requireApiActor } from "@/server/auth/actor";
import { privateRead } from "@/server/auth/requests";
import { handle } from "@/server/http";

export function GET() {
  return handle(async () => Response.json(await operationalDashboard(await requireApiActor()), privateRead));
}
