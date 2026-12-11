import { config } from "@/server/config";
import { handle, HttpError, safeEquals } from "@/server/http";
import { runScheduledJobs } from "@/server/jobs/worker";

export function POST(request: Request) {
  return handle(async () => {
    if (!safeEquals(request.headers.get("authorization") ?? "", `Bearer ${config().JOB_SECRET}`)) {
      throw new HttpError(403, "FORBIDDEN", "A scheduler credential is required.");
    }
    const result = await runScheduledJobs();
    console.info(JSON.stringify({ event: "scheduled_jobs", ...result }));
    return Response.json(result);
  });
}
