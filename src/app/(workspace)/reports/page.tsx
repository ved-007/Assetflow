import Link from "next/link";
import { BarChart3, Download } from "lucide-react";
import { z } from "zod";
import { BookingHeatmap, ReportChart, UtilizationTrendChart } from "@/features/reports/chart";
import { metrics, reportFilters, reportMetrics, trendColumns, trendRows, type Metric } from "@/features/reports/model";
import { readReport } from "@/features/reports/queries";
import { requirePageActor } from "@/server/auth/actor";
import { database } from "@/server/db/client";
import { withWorkspace } from "@/server/db/scope";
import { sql } from "drizzle-orm";

export const metadata = { title: "Reports" };
const titles: Record<Metric,string> = { utilization: "Utilization",usage: "Usage",repairs: "Repair frequency",deadlines: "Service and retirement",
  allocation: "Allocation",heatmap: "Booking heatmap" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string,string | undefined>> }) {
  const actor = await requirePageActor("/reports");
  if (actor.role === "employee" || (actor.role === "head" && !actor.departmentId)) return <section className="guided-panel welcome-panel">
    <h1>Reports are restricted</h1><p>Report access requires an organization or department reporting role.</p>
    <Link className="button secondary" href="/dashboard">Back to dashboard</Link></section>;
  const params = Object.fromEntries(Object.entries(await searchParams).filter(([,value]) => value));
  const selected = z.enum(metrics).catch("utilization").parse(params.metric);
  const filters = reportFilters.safeParse(params);
  if (!filters.success || (actor.role === "head" && filters.data.department && filters.data.department !== actor.departmentId)) {
    return <section className="guided-panel welcome-panel"><h1>Check report filters</h1><p>Choose a valid date range and your authorized department.</p>
      <Link href="/reports" className="button secondary">Clear filters</Link></section>;
  }
  const input = filters.data;
  const [report,options] = await Promise.all([readReport(actor,selected,input),withWorkspace(database(),actor.workspaceId,async (tx) => {
    const dept = actor.role === "head" ? actor.departmentId : null;
    const { rows: resources } = await tx.execute<{id:string;name:string;tag:string}>(sql`SELECT id,name,tag FROM assets WHERE (${dept}::uuid IS NULL OR home_department_id = ${dept}) ORDER BY tag,id`);
    const { rows: categories } = await tx.execute<{id:string;name:string}>(sql`SELECT id,name FROM categories c WHERE ${dept}::uuid IS NULL OR EXISTS
      (SELECT id FROM assets a WHERE a.category_id = c.id AND a.home_department_id = ${dept}) ORDER BY name,id`);
    const { rows: departments } = await tx.execute<{id:string;name:string}>(sql`SELECT id,name FROM departments WHERE (${dept}::uuid IS NULL OR id = ${dept}) ORDER BY name,id`);
    return { resources,categories,departments };
  })]);
  const query = new URLSearchParams(Object.entries(input).filter((entry): entry is [string,string] => typeof entry[1] === "string"));
  query.set("from",report.filters.from);
  query.set("to",report.filters.to);
  const meta = reportMetrics[selected];
  return <div className="workspace-content">
    <header className="page-heading"><div><h1>Reports</h1><p className="page-intro">{actor.role === "head" ? "Department reporting" : "Organization reporting"} · {actor.timezone}</p></div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {selected === "utilization" && (report.trend?.length ?? 0) > 0 && <a className="button secondary" href={`/api/v1/reports/utilization/export?view=trend&${query}`}><Download size={16} /> Export trend CSV</a>}
        <a className="button secondary" href={`/api/v1/reports/${selected}/export?${query}`}><Download size={16} /> Export CSV</a>
      </div></header>
    <nav className="view-tabs" aria-label="Report metric">{metrics.map((metric) => <Link key={metric} aria-current={metric === selected ? "page" : undefined}
      href={`/reports?metric=${metric}&${query}`}>{titles[metric]}</Link>)}</nav>
    <form className="catalog-filter report-filters" action="/reports">
      <input type="hidden" name="metric" value={selected} />
      <label>From<input name="from" type="date" required defaultValue={report.filters.from} /></label>
      <label>To<input name="to" type="date" required defaultValue={report.filters.to} /></label>
      <label>Category<select name="category" defaultValue={input.category ?? ""}><option value="">All categories</option>{options.categories.map(({id,name}) => <option value={id} key={id}>{name}</option>)}</select></label>
      <label>Department<select name="department" defaultValue={input.department ?? (actor.role === "head" ? actor.departmentId ?? "" : "")}>
        {actor.role !== "head" && <option value="">All departments</option>}{options.departments.map(({id,name}) => <option value={id} key={id}>{name}</option>)}</select></label>
      <label>Resource<select name="resource" defaultValue={input.resource ?? ""}><option value="">All assets</option>{options.resources.map(({id,name,tag}) => <option value={id} key={id}>{tag} · {name}</option>)}</select></label>
      <button className="button primary" type="submit">Apply filters</button>
    </form>
    <section className="operations-panel report-panel">
      <header className="section-bar"><h2>{meta.title}</h2><span className="report-legend"><span aria-hidden="true" />{meta.unit}</span></header>
      {selected === "utilization" && report.trend && report.trend.length > 0 && <>
        <p className="report-note">{report.trend[0].granularity === "day" ? "Daily" : "Weekly"} utilization trend in {actor.timezone}. Gaps indicate N/A (zero eligible hours).</p>
        <UtilizationTrendChart trend={report.trend} />
      </>}
      {selected !== "utilization" && report.chart.length > 0 && <ReportChart chart={report.chart} unit={meta.unit} percentage={false} />}
      {selected === "utilization" && report.chart.length > 0 && <ReportChart chart={report.chart} unit={`Mode summary (${meta.unit})`} percentage />}
      {selected === "heatmap" && report.rows.length > 0 && <BookingHeatmap rows={report.rows} />}
      {!report.rows.length && <div className="empty-state"><BarChart3 size={24} aria-hidden="true" /><h3>No report data</h3>
        <p>Try a different date range or clear the filters.</p><Link className="button secondary" href={`/reports?metric=${selected}`}>Clear filters</Link></div>}
      {report.note && <p className="report-note">{report.note}</p>}
      {selected === "utilization" && report.rows.length > 0 && <p className="report-note">Custody is a proxy for use. N/A means the asset had no eligible time.</p>}
    </section>
    {selected === "utilization" && report.trend && report.trend.length > 0 && <details className="report-details" open><summary>Trend buckets</summary>
      <div className="table-panel" role="region" aria-label="Utilization trend data" tabIndex={0}><table className="data-table"><caption className="sr-only">Utilization trend over time</caption>
        <thead><tr>{trendColumns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{trendRows(report.trend).map((row,index) => <tr key={index}>{row.map((value,column) =>
          column === 0 ? <th scope="row" key={column}>{value}</th> : <td key={column}>{value ?? "N/A"}</td>)}</tr>)}</tbody>
      </table></div>
    </details>}
    {report.rows.length > 0 && <details className="report-details" open={selected !== "heatmap"}><summary>Data table</summary>
      <div className="table-panel" role="region" aria-label="Report data" tabIndex={0}><table className="data-table"><caption className="sr-only">{meta.title}</caption>
        <thead><tr>{report.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{report.rows.map((row,index) => <tr key={index}>{row.map((value,column) =>
          column === 0 ? <th scope="row" key={column}>{value}</th> : <td key={column}>{value ?? (selected === "utilization" ? "N/A" : "—")}</td>)}</tr>)}</tbody>
      </table></div>
    </details>}
  </div>;
}
