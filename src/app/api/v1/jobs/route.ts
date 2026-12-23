import { config } from "@/server/config";
import { handle, HttpError, safeEquals } from "@/server/http";
import { readJobHealth, runScheduledJobs } from "@/server/jobs/worker";

function requireScheduler(request: Request) {
  if (!safeEquals(request.headers.get("authorization") ?? "", `Bearer ${config().JOB_SECRET}`)) {
    throw new HttpError(403, "FORBIDDEN", "A scheduler credential is required.");
  }
}

export function GET(request: Request) {
  return handle(async () => {
    requireScheduler(request);
    return Response.json(await readJobHealth(), { headers: { "Cache-Control": "no-store" } });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    requireScheduler(request);
    const result = await runScheduledJobs();
    console.info(JSON.stringify({ event: "scheduled_jobs", ...result }));
    return Response.json(result);
  });
}
