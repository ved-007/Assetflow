import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { z } from "zod";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";
import { CycleEditor } from "@/features/audits/audit-ui";
import { audits } from "@/features/audits/queries";
import { catalogOptions } from "@/features/organization/queries";
import { requirePageActor } from "@/server/auth/actor";
import { localDate, systemClock } from "@/server/clock";
import { HttpError } from "@/server/http";

export const metadata = { title: "Audits" };
const filters = z.object({ cursor: z.string().max(700).optional() });

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requirePageActor("/audits");
  const params = Object.fromEntries(Object.entries(await searchParams).filter(([, value]) => value !== "" && value !== undefined));
  const parsed = filters.safeParse(params);
  if (!parsed.success) {
    return <section className="guided-panel welcome-panel" role="alert"><h1>Check the audits page link</h1>
      <Link className="button secondary" href="/audits">Back to first page</Link></section>;
  }
  const cursor = parsed.data.cursor;
  let data: Awaited<ReturnType<typeof audits>>;
  let choices: Awaited<ReturnType<typeof catalogOptions>> | null;
  try {
    [data, choices] = await Promise.all([audits(actor, { cursor }), actor.role === "admin" ? catalogOptions(actor) : null]);
  } catch (error) {
    if (error instanceof HttpError && error.code === "INVALID_CURSOR") {
      return <section className="guided-panel welcome-panel" role="alert"><h1>Check the audits page link</h1>
        <Link className="button secondary" href="/audits">Back to first page</Link></section>;
    }
    throw error;
  }
  return <div className="workspace-content">
    <OperationalRefresh />
    <header className="page-heading"><div><h1>Audits</h1><p className="page-intro">Verify inventory against a frozen checklist.</p></div>
      {choices && <CycleEditor departments={choices.departments} locations={data.locations} members={data.members} today={localDate(systemClock.now(), actor.timezone)} />}</header>
    <div className="table-panel"><table className="data-table">
      <thead><tr><th scope="col">Cycle</th><th scope="col">Scope</th><th scope="col">Opens</th><th scope="col">Target close</th>
        <th scope="col">Progress</th><th scope="col">Status</th></tr></thead>
      <tbody>{data.cycles.map((cycle) => <tr key={cycle.id}><th scope="row"><Link className="table-link" href={`/audits/${cycle.id}`}>{cycle.name}</Link></th>
        <td>{cycle.scope_label}</td><td>{cycle.opens_on}</td><td>{cycle.closes_on}</td><td>{cycle.checked} of {cycle.count} checked</td>
        <td><span className={`status-pill capitalize ${cycle.state === "open" ? "positive" : ""}`}>{cycle.state}</span></td></tr>)}</tbody>
    </table>
    {!data.cycles.length && <div className="empty-state"><ClipboardList size={22} aria-hidden="true" /><h2>No audits in your scope</h2>
      <p>{cursor ? "No further audit cycles are on this page." : choices ? "Schedule a cycle to start an inventory check." : "An audit appears here when you’re assigned to it."}</p>
      {cursor && <Link className="button secondary" href="/audits">First page</Link>}</div>}
    {data.cycles.length > 0 && (cursor || data.next) && <div className="pagination-bar">
      {cursor && <Link className="button secondary" href="/audits">First page</Link>}
      {data.next && <Link className="button secondary" href={`/audits?${new URLSearchParams({ cursor: data.next })}`}>Next page</Link>}
    </div>}
    </div>
  </div>;
}
