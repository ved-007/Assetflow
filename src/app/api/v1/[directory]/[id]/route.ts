import { z } from "zod";
import { requireApiActor } from "@/server/auth/actor";
import { commandOrigin, handle, HttpError, parseBody } from "@/server/http";
import { categoryPatch, departmentPatch, memberForm } from "@/features/organization/schema";
import { saveCategory, saveDepartment, updateMember } from "@/features/organization/service";

export function PATCH(request: Request, context: { params: Promise<{ directory: string; id: string }> }) {
  return handle(async () => {
    commandOrigin(request);
    const actor = await requireApiActor();
    if (actor.role !== "admin") throw new HttpError(403, "FORBIDDEN", "Only Admins can change the directory.");
    const { directory, id } = await context.params;
    if (!z.uuid().safeParse(id).success) throw new HttpError(404, "NOT_FOUND", "That record is unavailable.");
    const result = z.uuid().safeParse(request.headers.get("idempotency-key"));
    if (!result.success) throw new HttpError(422, "INVALID_KEY", "Send a UUID Idempotency-Key.");
    const options = { actor, key: result.data };
    if (directory === "departments") return Response.json(await saveDepartment(options, await parseBody(request, departmentPatch), id));
    if (directory === "categories") return Response.json(await saveCategory(options, await parseBody(request, categoryPatch), id));
    if (directory === "members") return Response.json(await updateMember(options, id, await parseBody(request, memberForm)));
    throw new HttpError(404, "NOT_FOUND", "That directory is unavailable.");
  });
}
