import { z } from "zod";
import { requireApiActor } from "@/server/auth/actor";
import { commandOrigin, handle, HttpError, parseBody } from "@/server/http";
import { directory, isDirectory } from "@/features/organization/queries";
import { categoryForm, departmentForm, memberCreate } from "@/features/organization/schema";
import { enrollMember, saveCategory, saveDepartment } from "@/features/organization/service";
import { decodeCursor, encodeCursor } from "@/server/db/cursors";

type Context = { params: Promise<{ directory: string }> };
const cursorSchema = z.strictObject({ id: z.uuid(), name: z.string().max(100) });

export function GET(request: Request, context: Context) {
  return handle(async () => {
    const actor = await requireApiActor();
    const section = (await context.params).directory;
    if (!isDirectory(section)) throw new HttpError(404, "NOT_FOUND", "That directory is unavailable.");
    const params = new URL(request.url).searchParams;
    const query = z.object({ q: z.string().max(120).default(""), limit: z.coerce.number().min(1).max(100).int().default(25),
      cursor: z.string().max(500).optional() }).safeParse(Object.fromEntries(params));
    if (!query.success) throw new HttpError(422, "INVALID_INPUT", "Check your directory filters.");
    const result = await directory(actor, section, query.data.q, query.data.limit, decodeCursor(query.data.cursor, cursorSchema));
    return Response.json({ rows: result.rows, next: result.next ? encodeCursor(result.next) : null },
      { headers: { "Cache-Control": "private, no-store" } });
  });
}

export function POST(request: Request, context: Context) {
  return handle(async () => {
    commandOrigin(request);
    const actor = await requireApiActor();
    if (actor.role !== "admin") throw new HttpError(403, "FORBIDDEN", "Only Admins can change the directory.");
    const result = z.uuid().safeParse(request.headers.get("idempotency-key"));
    if (!result.success) throw new HttpError(422, "INVALID_KEY", "Send a UUID Idempotency-Key.");
    const options = { actor, key: result.data };
    const section = (await context.params).directory;
    if (section === "departments") return Response.json(await saveDepartment(options, await parseBody(request, departmentForm)), { status: 201 });
    if (section === "categories") return Response.json(await saveCategory(options, await parseBody(request, categoryForm)), { status: 201 });
    if (section === "members") return Response.json(await enrollMember(options, await parseBody(request, memberCreate)), { status: 201 });
    throw new HttpError(404, "NOT_FOUND", "That directory is unavailable.");
  });
}
