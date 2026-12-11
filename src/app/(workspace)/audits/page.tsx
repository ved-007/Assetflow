import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";
import { CycleEditor } from "@/features/audits/audit-ui";
import { audits } from "@/features/audits/queries";
import { catalogOptions } from "@/features/organization/queries";
import { requirePageActor } from "@/server/auth/actor";
import { localDate, systemClock } from "@/server/clock";

export const metadata = { title: "Audits" };

export default async function Page() {
  const actor = await requirePageActor("/audits");
  const [data, choices] = await Promise.all([audits(actor), actor.role === "admin" ? catalogOptions(actor) : null]);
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
      <p>{choices ? "Schedule a cycle to start an inventory check." : "An audit appears here when you’re assigned to it."}</p></div>}
    </div>
  </div>;
}
