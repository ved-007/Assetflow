import { z } from "zod";
import { metrics, reportFilters, reportView, trendColumns, trendRows } from "@/features/reports/model";
import { readReport } from "@/features/reports/queries";
import { requireApiActor } from "@/server/auth/actor";
import { csvResponse } from "@/server/csv";
import { handle, HttpError } from "@/server/http";

export function GET(request: Request, context: { params: Promise<{ metric: string }> }) {
  return handle(async () => {
    const actor = await requireApiActor();
    const metric = z.enum(metrics).safeParse((await context.params).metric);
    if (!metric.success) throw new HttpError(404,"NOT_FOUND","Unknown report.");
    const searchParams = new URL(request.url).searchParams;
    const filters = reportFilters.safeParse(Object.fromEntries(searchParams));
    const view = reportView.safeParse(searchParams.get("view") ?? undefined);
    if (!filters.success || !view.success) throw new HttpError(422,"INVALID_INPUT","Check the report filters.");
    const report = await readReport(actor,metric.data,filters.data);
    if (metric.data === "utilization" && view.data === "trend") {
      return csvResponse(`assetflow-${report.metric}-trend.csv`,[trendColumns,...trendRows(report.trend ?? [], true)]);
    }
    const rows = metric.data === "utilization"
      ? report.rows.map((row) => row.map((cell, index) => (index === 6 && cell === null ? "N/A" : cell)))
      : report.rows;
    return csvResponse(`assetflow-${report.metric}.csv`,[report.columns,...rows]);
  });
}
