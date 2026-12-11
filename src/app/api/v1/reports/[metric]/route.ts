import { z } from "zod";
import { metrics, reportFilters } from "@/features/reports/model";
import { readReport } from "@/features/reports/queries";
import { requireApiActor } from "@/server/auth/actor";
import { privateRead } from "@/server/auth/requests";
import { handle, HttpError } from "@/server/http";

export function GET(request: Request, context: { params: Promise<{ metric: string }> }) {
  return handle(async () => {
    const actor = await requireApiActor();
    const metric = z.enum(metrics).safeParse((await context.params).metric);
    if (!metric.success) throw new HttpError(404,"NOT_FOUND","Unknown report.");
    const filters = reportFilters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!filters.success) throw new HttpError(422,"INVALID_INPUT","Check the report filters.");
    return Response.json(await readReport(actor,metric.data,filters.data),privateRead);
  });
}
