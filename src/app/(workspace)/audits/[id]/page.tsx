import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, Lock, Paperclip } from "lucide-react";
import { z } from "zod";
import { AssetLabel } from "@/components/patterns/asset-label";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";
import { ReplaceAuditor, CloseAudit, FindingEditor, ObservationEditor } from "@/features/audits/audit-ui";
import { auditDetail } from "@/features/audits/queries";
import { requirePageActor } from "@/server/auth/actor";

export const metadata = { title: "Audit checklist" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const actor = await requirePageActor(`/audits/${id}`);
  const data = await auditDetail(actor, id);
  if (!data) notFound();
  const { cycle } = data;
  const { canReview } = data;
  return <div className="workspace-content">
    <OperationalRefresh />
    <Link className="button secondary audit-back" href="/audits">All audits</Link>
    <header className="page-heading"><div><h1>{cycle.name}</h1>
      <p className="page-intro">{cycle.scope_label} · {cycle.opens_on} to {cycle.closes_on}</p></div>
      <div className="page-actions"><a className="button secondary" href={`/api/v1/audits/${id}/export`}><Download size={16} /> Export discrepancies</a>
        {actor.role === "admin" && cycle.state !== "scheduled" && <CloseAudit cycle={cycle} correcting={cycle.state === "closed"} />}</div></header>
    <section className="audit-metadata">
      <div><span>Status</span><strong>{cycle.state === "closed" && <Lock size={15} />}{cycle.state[0].toUpperCase() + cycle.state.slice(1)}</strong></div>
      <div><span>Checklist</span><strong>{cycle.checked} of {cycle.count} checked</strong></div>
      <div><span>Auditors</span><strong>{data.assignees.map(({ member_label }) => member_label).join(", ")}</strong></div>
    </section>
    {data.replacements.length > 0 && <ReplaceAuditor key={cycle.version} cycle={cycle} choices={data.replacements}
      current={data.assignees.map(a => ({ id: a.member_id, name: a.member_label }))} />}
    <section className="audit-section">
      <h2 id="audit-checklist">Checklist</h2>
      <div className="table-panel" role="region" aria-labelledby="audit-checklist" tabIndex={0}><table className="data-table audit-table">
        <thead><tr><th scope="col">Asset</th><th scope="col">Expected location</th><th scope="col">Expected holder</th>
          <th scope="col">Observation</th><th scope="col">Observed location</th><th scope="col">Verifier</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{data.items.map((item) => <tr key={item.id}><th scope="row"><AssetLabel tag={item.expected_tag} /><small>{item.expected_name}</small></th>
          <td>{item.expected_location}</td><td>{item.expected_holder ?? "Unassigned"}</td>
          <td><span className="status-pill capitalize">{item.stale ? "Reinspection required" : item.observed ?? "Unchecked"}</span></td>
          <td>{item.observed_location ?? "—"}</td><td>{item.verifier_label ?? "—"}</td>
          <td>{cycle.state === "open" && cycle.assigned && <ObservationEditor key={item.version} item={item} cycle={cycle} />}</td></tr>)}</tbody>
      </table>{!data.items.length && <p className="empty-state">{cycle.state === "scheduled" ? "The checklist will snapshot assets when the cycle opens." : "No assets matched this scope at opening."}</p>}</div>
    </section>
    <section className="audit-section"><h2>Discrepancies</h2>
      <div className="operations-panel"><ul className="request-list">{data.findings.map((finding) => <li id={`finding-${finding.id}`} key={finding.id}>
        <div className="label-row"><AssetLabel tag={finding.expected_tag} /><span className="status-pill capitalize">{finding.state}</span></div>
        <h3>{finding.expected_name} <span className="request-kind">· {finding.kind === "location" ? "Location mismatch" : finding.kind}</span></h3>
        <p>{finding.notes ?? `Expected ${finding.expected_location}; found ${finding.observed_location ?? "unknown"}.`}</p>
        {finding.kind === "reversal" && <p>Reinspection found this item in place. Confirm to accept the change or dismiss to require another inspection.</p>}
        {finding.attachment_id && <a className="file-link" href={`/api/v1/files/${finding.attachment_id}`}><Paperclip size={16} /> View evidence</a>}
        {finding.decision_reason && <p className="inline-note">{finding.reviewer_label} · {finding.decision_reason}</p>}
        {canReview && finding.state === "pending" && <FindingEditor key={finding.version} finding={finding} />}
      </li>)}</ul>{!data.findings.length && <p className="empty-state">No discrepancies recorded.</p>}</div>
    </section>
    {data.items.some(i => i.revisions.length > 0) && <section className="audit-section"><h2>Earlier observations</h2>
      <ul className="request-list">{data.items.flatMap(i => i.revisions.map(r => <li key={i.id + r.version}>
        <h3>{i.expected_tag} · {r.observed} · {r.by}</h3><p>{r.at} {r.location} {r.notes}</p>
        {r.attachment && <a className="file-link" href={`/api/v1/files/${r.attachment}`}>View evidence</a>}
        {r.reviews.map(f => <p key={f.kind}>{f.kind} · {f.state} · {f.reviewer} {f.reason}</p>)}
      </li>))}</ul></section>}
    {data.corrections.length > 0 && <section className="audit-section"><h2>Corrections</h2><div className="operations-panel">
      <ul className="request-list">{data.corrections.map((record) => <li key={record.id}><h3>{record.actor_label}</h3><p>{record.reason}</p></li>)}</ul>
    </div></section>}
  </div>;
}
