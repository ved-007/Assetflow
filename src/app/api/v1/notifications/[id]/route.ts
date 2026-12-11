import { sql } from "drizzle-orm";
import { z } from "zod";
import { mutationActor, recordId } from "@/server/auth/requests";
import { assertVersion, missing, runCommand } from "@/server/db/commands";
import { handle, parseBody } from "@/server/http";

export function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const options = await mutationActor(request);
    const id = recordId((await context.params).id);
    const input = await parseBody(request, z.strictObject({ expectedVersion: z.number().int().positive() }));
    const result = await runCommand({ ...options, command: "notification.read", input: { id, ...input } }, async ({ tx, actor, now }) => {
      const { rows: [notification] } = await tx.execute<{ id: string; read_at: string | null; version: number }>(sql`
        SELECT id,read_at::text,version FROM notifications WHERE id = ${id} AND recipient_id = ${actor.id} FOR UPDATE
      `);
      if (!notification) missing("notification");
      if (notification.read_at) return notification;
      assertVersion(input.expectedVersion, notification.version);
      await tx.execute(sql`UPDATE notifications SET read_at = ${now},updated_at = ${now},version = version + 1 WHERE id = ${id}`);
      return { id, read_at: now.toISOString(), version: notification.version + 1 };
    });
    return Response.json(result);
  });
}
