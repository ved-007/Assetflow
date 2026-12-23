"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck, FilePlus2, Lock, Plus } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { useCommand } from "@/hooks/use-command";
import type { AuditCycle, AuditItem, Finding } from "./queries";
import { observations } from "./schema";

type Option = { id: string; name: string };

export function CycleEditor({ departments, locations, members, today }: { departments: Option[]; locations: { name: string }[]; members: Option[]; today: string }) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState("department");
  const command = useCommand();
  const router = useRouter();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = await command.submit<{ id: string }>("/api/v1/audits", "POST", {
      name: data.get("name"), departmentId: data.get("department") || null, location: data.get("location") || null,
      opensOn: data.get("opensOn"), closesOn: data.get("closesOn"), auditors: data.getAll("auditors"),
    });
    if (result) { setOpen(false); router.push(`/audits/${result.id}`); router.refresh(); }
  };
  return <Modal label="Schedule audit" description="Choose a scope, a date range and the people who will verify the assets."
    open={open} onOpenChange={setOpen} trigger={<button className="button primary" type="button"><Plus size={17} /> Schedule audit</button>}>
    <form className="form-stack" onSubmit={submit}>
      <label>Audit name<input name="name" minLength={3} maxLength={120} required /></label>
      <div className="form-grid"><label>Scope<select value={scope} onChange={(event) => setScope(event.target.value)}>
        <option value="department">Department</option><option value="location">Location</option></select></label>
        {scope === "department" ? <label>Department<select name="department" required defaultValue=""><option value="">Choose department</option>
          {departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          : <label>Location<select name="location" required defaultValue=""><option value="">Choose location</option>
            {locations.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>}</div>
      <div className="form-grid"><label>Opening date<input name="opensOn" type="date" min={today} defaultValue={today} required /></label>
        <label>Closing target<input name="closesOn" type="date" min={today} defaultValue={today} required /></label></div>
      <fieldset className="auditor-picker"><legend>Auditors</legend><p>Leave at least one Asset Manager off the team for independent review.</p>{members.map(({ id, name }) =>
        <label key={id} className="check-label"><input type="checkbox" name="auditors" value={id} /> {name}</label>)}</fieldset>
      {command.error && <p className="notice danger" role="alert">{command.error}</p>}
      <button className="button primary" type="submit" disabled={command.isPending}>{command.isPending ? "Scheduling…" : "Schedule audit"}</button>
    </form>
  </Modal>;
}

export function ObservationEditor({ item, cycle }: { item: AuditItem; cycle: AuditCycle; }) {
  const [open, setOpen] = useState(false);
  const [observed, setObserved] = useState(item.observed ?? "verified");
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const router = useRouter();
  const command = useCommand();
  const upload = useCommand();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("evidence");
    const attachment = file instanceof File && file.size > 0 ? file : null;
    let id = evidenceId;
    if (attachment && !evidenceId) {
      const body = new FormData();
      body.set("assetId", item.asset_id);
      body.set("purpose","audit");
      body.set("expectedVersion",String(item.asset_version));
      body.set("file", attachment);
      const created = await upload.submit<{ id: string }>("/api/v1/files", "POST", body);
      if (!created) return;
      id = created.id;
      setEvidenceId(id);
    }
    const result = await command.submit(`/api/v1/audits/${cycle.id}/items/${item.asset_id}`, "PUT", {
      observed, observedLocation: data.get("location") || null, notes: data.get("notes") || null, attachmentId: id, expectedVersion: item.version,
    });
    if (result) { setOpen(false); router.refresh(); }
  }
  return <Modal label="Record observation" description={`${item.expected_tag} · ${item.expected_name}`} open={open} onOpenChange={value => { setOpen(value); setEvidenceId(null); }}
    trigger={<button type="button" className="button secondary"><ClipboardCheck size={16} />{item.stale ? "Reinspect" : "Record check"}</button>}>
    <form className="form-stack" onSubmit={submit}>
      <label>Observation<select value={observed} onChange={(event) => setObserved(event.target.value as typeof observed)}>
        {observations.map((status) => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}</select></label>
      {observed !== "missing" && <label>Observed location<input name="location" defaultValue={item.observed_location ?? item.expected_location} required maxLength={120} /></label>}
      <label>Notes<textarea name="notes" required={observed !== "verified"} defaultValue={item.notes ?? ""} maxLength={2000} /></label>
      <label>Optional evidence<input type="file" name="evidence" onChange={() => setEvidenceId(null)} accept="image/jpeg,image/png,image/webp,application/pdf" /></label>
      {(upload.error || command.error) && <p className="notice danger" role="alert">{upload.error || command.error}</p>}
      <button className="button primary" type="submit" disabled={upload.isPending || command.isPending}>{upload.isPending || command.isPending ? "Saving…" : "Save observation"}</button>
    </form>
  </Modal>;
}

export function FindingEditor({ finding }: { finding: Finding }) {
  const [open, setOpen] = useState(false);
  const command = useCommand();
  const router = useRouter();
  return <Modal label="Resolve discrepancy" description={`${finding.expected_tag} · ${finding.kind}`} open={open} onOpenChange={setOpen}
    trigger={<button className="button secondary" type="button">Review finding</button>}>
    <form className="form-stack" onSubmit={async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      if (await command.submit(`/api/v1/findings/${finding.id}/decision`, "POST", {
        decision: data.get("decision"), reason: data.get("reason"), expectedVersion: finding.version,
      })) { setOpen(false); router.refresh(); }
    }}>
      <label>Decision<select name="decision"><option value="confirmed">Confirm finding</option><option value="dismissed">Dismiss finding</option></select></label>
      <label>Decision reason<textarea name="reason" required minLength={3} maxLength={1500} /></label>
      {command.error && <p className="notice danger" role="alert">{command.error}</p>}
      <button className="button primary" type="submit" disabled={command.isPending}>{command.isPending ? "Saving…" : "Save finding"}</button>
    </form>
  </Modal>;
}

export function CloseAudit({ cycle, correcting = false }: { cycle: AuditCycle; correcting?: boolean }) {
  const [open, setOpen] = useState(false);
  const command = useCommand();
  const router = useRouter();
  const title = correcting ? "Record correction" : "Close audit";
  return <Modal label={title} description={correcting ? "This adds a linked record to the closed report." :
    "Closing applies confirmed findings and locks the checklist, decisions and report."} open={open} onOpenChange={setOpen}
    trigger={<button className={`button ${correcting ? "secondary" : "primary"}`} type="button">
      {correcting ? <FilePlus2 size={16} /> : <Lock size={16} />}{title}
    </button>}>
    <form className="form-stack" onSubmit={async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      if (await command.submit(`/api/v1/audits/${cycle.id}/${correcting ? "corrections" : "close"}`, "POST", {
        expectedVersion: cycle.version, ...(correcting ? { reason: form.get("reason") } : {}),
      })) { setOpen(false); router.refresh(); }
    }}>
      {correcting ? <label>Correction notes<textarea name="reason" required minLength={3} maxLength={1500} /></label>
        : <label className="check-label"><input type="checkbox" required /> Confirm closure</label>}
      {command.error && <p className="notice danger" role="alert">{command.error}</p>}
      <button className="button primary" type="submit" disabled={command.isPending}>{command.isPending ? "Saving…" : title}</button>
    </form>
  </Modal>;
}

export function ReplaceAuditor({ cycle, current, choices }: { cycle: AuditCycle; current: Option[]; choices: Option[] }) {
  const command = useCommand();
  const router = useRouter();
  return <details className="guided-panel"><summary>Replace an auditor</summary>
    <form className="form-stack" onSubmit={async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      if (await command.submit(`/api/v1/audits/${cycle.id}`, "PATCH", { expectedVersion: cycle.version, from: form.get("from"), to: form.get("to") })) router.refresh();
    }}>
      <label>Current auditor<select name="from">{current.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label>Replacement<select name="to" required defaultValue=""><option value="">Choose a member</option>
        {choices.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <p>Previous observations are retained. Anyone assigned to this cycle stays ineligible to review findings.</p>
      {command.error && <p role="alert">{command.error}</p>}
      <button className="button secondary" disabled={command.isPending}>Save replacement</button>
    </form>
  </details>;
}
