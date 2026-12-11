import { createHmac } from "node:crypto";
import { downloadFile, authorizedFile } from "@/features/assets/files";
import { requireApiActor, type Actor } from "@/server/auth/actor";
import { systemClock } from "@/server/clock";
import { config } from "@/server/config";
import { missing } from "@/server/db/commands";
import { recordId } from "@/server/auth/requests";
import { handle, safeEquals } from "@/server/http";

function signature(actor: Actor, id: string, expiry: string) {
  return createHmac("sha256", config().BETTER_AUTH_SECRET)
    .update(`file:${actor.workspaceId}:${actor.id}:${id}:${expiry}`).digest("base64url");
}

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireApiActor();
    const id = recordId((await context.params).id);
    const url = new URL(request.url);
    const now = systemClock.now().getTime();
    const expiry = url.searchParams.get("expires");
    const token = url.searchParams.get("sig");
    if (expiry === null && token === null) {
      await authorizedFile(actor, id);
      const nextExpiry = String(now + 60_000);
      const query = new URLSearchParams({ expires: nextExpiry, sig: signature(actor, id, nextExpiry) });
      return new Response(null, { status: 307, headers: { Location: `/api/v1/files/${id}?${query}`,
        "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
    }
    if (!expiry || !token || !/^\d{13}$/.test(expiry) || Number(expiry) <= now || !safeEquals(token, signature(actor, id, expiry))) {
      missing("attachment");
    }
    return downloadFile(actor, id);
  });
}
