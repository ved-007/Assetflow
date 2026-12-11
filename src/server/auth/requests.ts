import { z } from "zod";
import { commandOrigin, HttpError } from "../http";
import { requireApiActor } from "./actor";

export async function mutationActor(request: Request) {
  commandOrigin(request);
  const actor = await requireApiActor();
  const key = z.uuid().safeParse(request.headers.get("idempotency-key"));
  if (!key.success) throw new HttpError(422, "INVALID_KEY", "Send a UUID Idempotency-Key.");
  return { actor, key: key.data };
}

export function recordId(id: string) {
  if (!z.uuid().safeParse(id).success) throw new HttpError(404, "NOT_FOUND", "That record is unavailable.");
  return id;
}

export const privateRead = { headers: { "Cache-Control": "private, no-store" } };
