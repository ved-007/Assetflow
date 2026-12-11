import { sql } from "drizzle-orm";
import { database } from "@/server/db/client";
import { config } from "@/server/config";

export async function GET() {
  const started = performance.now();
  const respond = (ready: boolean) => Response.json({ status: ready ? "ready" : "unavailable" }, {
    status: ready ? 200 : 503,
    headers: { "Cache-Control": "no-store", "Server-Timing": `readiness;dur=${(performance.now() - started).toFixed(1)}` },
  });
  try {
    config();
    const { rows: [check] } = await database().execute<{ ready: boolean }>(sql`
      SELECT real_workspace() IS NOT NULL AND NOT rolsuper AND NOT rolbypassrls AS ready
      FROM pg_roles WHERE rolname = current_user
    `);
    return respond(check?.ready === true);
  } catch {
    return respond(false);
  }
}
