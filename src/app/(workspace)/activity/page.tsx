import Link from "next/link";
import { History } from "lucide-react";
import { activityAreas, activityFilters, activityLog } from "@/features/inbox/activity";
import { requirePageActor } from "@/server/auth/actor";
import { HttpError } from "@/server/http";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";

export const metadata = { title: "Activity" };
const areaLabels = { asset:"Assets",custody:"Custody",booking:"Bookings",maintenance:"Maintenance",audit:"Audits",
  department:"Departments",category:"Categories",member:"People" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string,string | undefined>> }) {
  const actor = await requirePageActor("/activity");
  const parsed = activityFilters.safeParse(Object.fromEntries(Object.entries(await searchParams).filter(([,value]) => value)));
  let data: Awaited<ReturnType<typeof activityLog>> | undefined;
  if (parsed.success) {
    try { data = await activityLog(actor,parsed.data); }
    catch (error) { if (!(error instanceof HttpError) || error.code !== "INVALID_CURSOR") throw error; }
  }
  if (!data || !parsed.success) return <section className="guided-panel welcome-panel"><h1>Check activity filters</h1>
    <Link className="button secondary" href="/activity">Clear filters</Link></section>;
  const area = parsed.data.area;
  const date = new Intl.DateTimeFormat("en-IN",{ dateStyle:"medium",timeStyle:"short",timeZone:actor.timezone });
  return <div className="workspace-content"><OperationalRefresh />
    <header className="page-heading"><div><h1>Activity</h1><p className="page-intro">A record of changes in your workspace scope.</p></div>
      <Link href="/inbox" className="button secondary">Open inbox</Link></header>
    <form className="catalog-filter" action="/activity"><label>Activity area<select defaultValue={area ?? ""} name="area">
      <option value="">All activity</option>{activityAreas.map((item) => <option value={item} key={item}>{areaLabels[item]}</option>)}</select></label>
      <button className="button secondary" type="submit">Apply filter</button></form>
    <section className="operations-panel">
      {data.rows.length ? <ol className="event-feed">{data.rows.map((entry) => <li key={entry.id}>
        <span className="specimen-icon"><History size={16} aria-hidden="true" /></span>
        <div><h2>{entry.href ? <Link href={entry.href}>{entry.entity_label}</Link> : entry.entity_label}</h2>
          <p>{entry.summary ?? <><strong>{entry.actor_label}</strong> · <span className="event-action">{entry.action.replaceAll("."," · ").replaceAll("_"," ")}</span></>}</p>
          {entry.details.length > 0 && <details><summary>Change details</summary><dl>{entry.details.map(({ key,value }) =>
            <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl></details>}</div>
        <time dateTime={entry.time}>{date.format(new Date(entry.time))}</time>
      </li>)}</ol> : <div className="empty-state"><History size={23} aria-hidden="true" /><h2>No activity found</h2><p>Visible changes will appear here.</p>
        {area && <Link className="button secondary" href="/activity">Clear filters</Link>}</div>}
    </section>
    {data.next && <Link className="button secondary next-page" href={`/activity?${new URLSearchParams({ cursor:data.next,...(area ? { area } : {}) })}`}>Older activity</Link>}
  </div>;
}
