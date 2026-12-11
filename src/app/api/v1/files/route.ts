import { z } from "zod";
import { attachFile } from "@/features/assets/files";
import { mutationActor } from "@/server/auth/requests";
import { handle, HttpError } from "@/server/http";
import { maxFileSize } from "@/server/storage/validation";

const fields = z.strictObject({ assetId: z.uuid(), expectedVersion: z.coerce.number().int().positive(),
  purpose: z.enum(["asset","repair","audit"]).default("asset"),
  file: z.instanceof(File) });

export function POST(request: Request) {
  return handle(async () => {
    const actor = await mutationActor(request);
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data") || !request.body) {
      throw new HttpError(422, "INVALID_INPUT", "Choose an attachment.");
    }
    const reader = request.body.getReader();
    let bytes = 0;
    const chunks: Uint8Array[] = [];
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxFileSize + 16_384) {
          await reader.cancel();
          throw new HttpError(422, "FILE_SIZE", "Choose a file up to 5 MB.");
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const multipart = await new Response(Buffer.concat(chunks), { headers: request.headers }).formData().catch(() => null);
    if (!multipart) throw new HttpError(422, "INVALID_INPUT", "Choose a valid attachment.");
    const payload = fields.safeParse(Object.fromEntries(multipart));
    if (!payload.success) throw new HttpError(422, "INVALID_INPUT", "Check the attachment details.");
    return Response.json(await attachFile(actor, payload.data), { status: 201 });
  });
}
