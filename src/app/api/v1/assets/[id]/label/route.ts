import QRCode from "qrcode";
import { getAsset } from "@/features/assets/queries";
import { requireApiActor } from "@/server/auth/actor";
import { recordId } from "@/server/auth/requests";
import { config } from "@/server/config";
import { missing } from "@/server/db/commands";
import { handle } from "@/server/http";

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireApiActor();
    const id = recordId((await context.params).id);
    if (!await getAsset(actor, id)) missing("asset");
    const url = new URL(`/assets/${id}`, config().BETTER_AUTH_URL);
    const png = await QRCode.toBuffer(url.href, { width: 192, margin: 2, errorCorrectionLevel: "M" });
    return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" } });
  });
}
