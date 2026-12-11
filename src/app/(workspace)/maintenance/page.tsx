import Link from "next/link";
import { Clock3, Paperclip, Wrench } from "lucide-react";
import { z } from "zod";
import { AssetLabel } from "@/components/patterns/asset-label";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";
import { maintenanceData, type RepairDisplay } from "@/features/maintenance/queries";
import { ReportIssue, RepairAction } from "@/features/maintenance/repair-ui";
import { repairLabels, repairStates } from "@/features/maintenance/schema";
import { requirePageActor } from "@/server/auth/actor";

export const metadata = { title: "Maintenance" };
const filters = z.object({
  repair: z.uuid().optional(), asset: z.uuid().optional(), state: z.enum(repairStates).optional(),
  view: z.enum(["board","list"]).default("board"), today: z.literal("1").optional(), report: z.literal("1").optional(),
});

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePageActor("/maintenance");
  const parsed = filters.safeParse(Object.fromEntries(Object.entries(await searchParams).filter(([, value]) => value)));
  if (!parsed.success) return <section className="guided-panel welcome-panel"><h1>Check the maintenance filters</h1><Link className="button secondary" href="/maintenance">Clear filters</Link></section>;
  const query = parsed.data;
  const data = await maintenanceData(actor, { ...query, today: Boolean(query.today) });
  const viewParams = Object.entries({ asset: query.asset, repair: query.repair, today: query.today })
    .flatMap(([name, value]) => value ? [[name, value]] : []);
  const viewUrl = (view: "board" | "list") =>
    `/maintenance?${new URLSearchParams([...viewParams, ...(query.state ? [["state", query.state]] : []), ["view", view]])}`;
  const dailyAssets = query.today && query.view === "list" ? Map.groupBy(data.repairs, (repair) => repair.asset_id) : null;
  const age = (value: string) => {
    const minutes = Math.max(0, Math.floor((Date.parse(data.refreshedAt) - Date.parse(value)) / 60_000));
    return minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / 1440)} d ago`;
  };
  const card = (repair: RepairDisplay) => <article key={repair.id} className="repair-card">
    <div className="label-row"><AssetLabel tag={repair.tag} /><span className={`priority priority-${repair.priority}`}>{repair.priority}</span></div>
    <h3><Link className="asset-name-link" href={`/assets/${repair.asset_id}`}>{repair.name}</Link></h3>
    <p>{repair.description}</p>
    <div className="repair-meta"><span>{repair.reporter_label}</span><span><Clock3 size={13} aria-hidden="true" />{age(repair.opened_at)}</span></div>
    {repair.holder && <p className="repair-holder">Custody · {repair.holder}</p>}
    {repair.technician_label && <p className="repair-holder">Technician · {repair.technician_label}</p>}
    {repair.attachment_id && <a className="file-link" href={`/api/v1/files/${repair.attachment_id}`}><Paperclip size={15} aria-hidden="true" /> Evidence</a>}
    {repair.decision_reason && <p className="inline-note">{repair.decision_reason}</p>}
    {repair.resolution && <p className="inline-note">{repair.resolution}</p>}
    <RepairAction key={repair.version} repair={repair} role={actor.role} actorId={actor.id} technicians={data.technicians} timezone={actor.timezone} />
  </article>;
  return <div className="workspace-content maintenance-content">
    <OperationalRefresh />
    <header className="page-heading"><div><h1>{query.today ? "Maintenance today" : "Maintenance"}</h1><p className="page-intro">
      {query.today ? `Approved repairs during the current day in ${actor.timezone}.` : "Review faults, assign technicians and track repairs."}</p></div>
      <ReportIssue assets={data.assets} initialAsset={query.asset} autoOpen={query.report === "1"} /></header>
    <div className="page-actions maintenance-view">
      <nav className="view-tabs" aria-label="Maintenance view"><Link href={viewUrl("board")} aria-current={query.view === "board" ? "page" : undefined}>Board</Link>
        <Link href={viewUrl("list")} aria-current={query.view === "list" ? "page" : undefined}>List</Link></nav>
      <form className="catalog-filter" action="/maintenance">
        <label>Status<select name="state" defaultValue={query.state ?? ""}><option value="">All statuses</option>
          {repairStates.map((state) => <option value={state} key={state}>{repairLabels[state]}</option>)}</select></label>
        {viewParams.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <input type="hidden" name="view" value={query.view} /><button type="submit" className="button secondary">Apply filters</button>
      </form>
      {(query.state || query.asset || query.repair || query.today) && <Link className="button secondary" href="/maintenance">Clear filters</Link>}
    </div>
    {!data.repairs.length ? <section className="operations-panel"><div className="empty-state"><Wrench size={22} aria-hidden="true" />
      <h2>{query.state || query.repair || query.today ? "No matching repairs" : "No repairs to show"}</h2><p>Reported issues will appear here.</p></div></section> : <>
      {query.view === "board" && <div className="repair-board" aria-label="Repair board">
        {(query.state ? [query.state] : repairStates).map((state) => <section className="repair-column" key={state}>
          <header><h2>{repairLabels[state]}</h2><span>{data.repairs.filter((repair) => repair.state === state).length}</span></header>
          {data.repairs.filter((repair) => repair.state === state).map(card)}
        </section>)}
      </div>}
      {dailyAssets ? <ul className="repair-list" aria-label="Assets in maintenance today">
        {Array.from(dailyAssets, ([id, repairs]) => <li className="repair-list" key={id}>
          <h2>{repairs[0].name} · {repairs[0].tag}</h2>
          {repairs.map((repair) => <div key={repair.id}><p>{repairLabels[repair.state]}</p>{card(repair)}</div>)}
        </li>)}
      </ul> : <div className={query.view === "board" ? "repair-list mobile-only" : "repair-list"} aria-label="Repair list">
        {data.repairs.map((repair) => <div key={repair.id}><h2>{repairLabels[repair.state]}</h2>{card(repair)}</div>)}
      </div>}
    </>}
  </div>;
}
