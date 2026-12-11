"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Ellipsis, Plus, Wrench } from "lucide-react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/dialog";
import { useCommand } from "@/hooks/use-command";
import { conditions } from "@/features/assets/schema";
import type { Role } from "@/features/organization/roles";
import type { RepairDisplay, RepairAsset } from "./queries";
import { priorities } from "./schema";
import type { Impact } from "./service";

export function ReportIssue({ assets, initialAsset, autoOpen = false }: {
  assets: RepairAsset[]; initialAsset?: string; autoOpen?: boolean;
}) {
  const [open, setOpen] = useState(autoOpen);
  const router = useRouter();
  const command = useCommand();
  const upload = useCommand();
  const [stored, setStored] = useState<{ id: string; assetId: string; fingerprint: string } | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const asset = assets.find((item) => item.id === fields.get("asset"));
    if (!asset) return;
    const file = fields.get("photo");
    const attachment = file instanceof File && file.size ? file : null;
    let attachmentId: string | null = null;
    if (attachment) {
      const fingerprint = typeof attachment === "string" ? attachment : `${attachment.name}:${attachment.size}:${attachment.lastModified}`;
      if (stored?.assetId === asset.id && stored.fingerprint === fingerprint) attachmentId = stored.id;
      else {
        const body = new FormData();
        body.set("assetId", asset.id);
        body.set("expectedVersion", String(asset.version));
        body.set("purpose", "repair");
        body.set("file", attachment);
        const result = await upload.submit<{ id: string }>("/api/v1/files", "POST", body);
        if (!result) return;
        attachmentId = result.id;
        setStored({ id: result.id, assetId: asset.id, fingerprint });
      }
    }
    const result = await command.submit<{ id: string }>("/api/v1/repairs", "POST", {
      assetId: asset.id, description: fields.get("description"), priority: fields.get("priority"), attachmentId,
    });
    if (result) { setOpen(false); setStored(null); router.push(`/maintenance?repair=${result.id}`); router.refresh(); }
  }

  return <Modal label="Report an issue" description="Describe the fault and how urgently it needs attention." open={open} onOpenChange={setOpen}
    trigger={<button className="button primary" type="button"><Plus size={17} aria-hidden="true" /> Report issue</button>}>
    <form className="form-stack" onSubmit={save}>
      <label>Asset<select name="asset" defaultValue={initialAsset ?? ""} required><option value="">Choose equipment</option>
        {assets.map((asset) => <option value={asset.id} key={asset.id}>{asset.tag} · {asset.name}</option>)}</select></label>
      <label>Priority<select name="priority" defaultValue="normal">{priorities.map((priority) =>
        <option key={priority} value={priority}>{priority[0].toUpperCase() + priority.slice(1)}</option>)}</select></label>
      <label>Issue description<textarea name="description" required minLength={5} maxLength={2000} /></label>
      <label>Optional photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" /></label>
      {(command.error || upload.error) && <p className="notice danger" role="alert">{command.error || upload.error}</p>}
      <button className="button primary" type="submit" disabled={command.isPending || upload.isPending}>{command.isPending || upload.isPending ? "Saving…" : "Send report"}</button>
    </form>
  </Modal>;
}

type VisibleImpact = Omit<Impact, "organizerId">;

function ReviewImpact({ repair, timezone }: { repair: RepairDisplay; timezone: string }) {
  const [impacts, setImpacts] = useState<VisibleImpact[] | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const command = useCommand();
  const router = useRouter();
  const [reject, setReject] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/v1/repairs/${repair.id}/impact`, { signal: controller.signal }).then(async (response) => {
      const result = await response.json();
      if (response.ok) setImpacts(result.affected);
      else setError(result.error?.message ?? "Couldn’t load booking impact.");
    }).catch(() => { if (!controller.signal.aborted) setError("Couldn’t load booking impact. Close and try again."); });
    return () => controller.abort();
  }, [repair.id]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const result = await command.submit(`/api/v1/repairs/${repair.id}/transitions`, "POST", reject
      ? { action: "reject", reason: form.get("reason"), expectedVersion: repair.version }
      : { action: "approve", confirmed: confirm, expectedVersion: repair.version, affected: impacts?.map(({ id, version }) => ({ id, version })) ?? [] });
    if (result) { router.refresh(); setError(""); }
  }

  const updated = Array.isArray(command.details?.affected) ? command.details.affected as VisibleImpact[] : null;
  const view = updated ?? impacts;
  return <form className="form-stack" onSubmit={save}>
    <label>Decision<select value={reject ? "reject" : "approve"} onChange={(event) => { setReject(event.target.value === "reject"); setConfirm(false); }}>
      <option value="approve">Approve repair</option><option value="reject">Reject repair</option></select></label>
    {reject ? <label>Rejection reason<textarea required name="reason" minLength={3} maxLength={1000} /></label> : <>
      {!view && !error && <p role="status">Loading booking impact…</p>}
      {view?.length ? <div className="inline-note"><strong>{view.length} affected {view.length === 1 ? "booking" : "bookings"}</strong>
        <ul className="impact-list">{view.map((item) => <li key={item.id}>
          {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(item.startsAt))}
          {" · "}{item.ongoing ? "End ongoing session" : "Cancel reservation"}
        </li>)}</ul>
        <label className="check-label" key={view.map(({ id, version }) => `${id}:${version}`).join(",")}>
          <input type="checkbox" required onChange={(event) => setConfirm(event.target.checked)} /> Confirm the booking changes
        </label>
      </div> : view && <p className="inline-note">No current or future bookings are affected.</p>}
    </>}
    {(command.error || error) && <p className="notice danger" role="alert">{command.error || error}</p>}
    <button className="button primary" type="submit" disabled={command.isPending || !reject && !view}>{command.isPending ? "Saving…" : reject ? "Reject repair" : "Approve repair"}</button>
  </form>;
}

export function RepairAction({ repair, role, actorId, technicians, timezone }: {
  repair: RepairDisplay; role: Role; actorId: string; technicians: { id: string; name: string }[]; timezone: string;
}) {
  const [open, setOpen] = useState(false);
  const command = useCommand();
  const router = useRouter();
  const action = role === "manager" && repair.reporter_id !== actorId && repair.state === "pending" ? "review"
    : role === "manager" && repair.state === "approved" ? "assign"
      : repair.technician_id === actorId && repair.state === "assigned" ? "start"
        : repair.technician_id === actorId && repair.state === "in_progress" ? "resolve" : null;
  if (!action) return null;
  const label = { review: "Review report", assign: "Assign technician", start: "Start repair", resolve: "Resolve repair" }[action];

  return <Modal label={label} description={`${repair.tag} · ${repair.name}`} open={open} onOpenChange={setOpen}
    trigger={<button className="button secondary" type="button"><Ellipsis size={16} aria-hidden="true" />{label}</button>}>
    {action === "review" ? <ReviewImpact repair={repair} timezone={timezone} /> :
      <form className="form-stack" onSubmit={async (event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const payload = { action, expectedVersion: repair.version, ...(action === "assign" ? { technicianId: fields.get("technicianId") }
          : action === "resolve" ? { resolution: fields.get("resolution"), condition: fields.get("condition"), nextServiceOn: fields.get("service") || null } : {}) };
        if (await command.submit(`/api/v1/repairs/${repair.id}/transitions`, "POST", payload)) { setOpen(false); router.refresh(); }
      }}>
        {action === "assign" && <label>Technician<select name="technicianId" required defaultValue=""><option value="">Choose an active member</option>
          {technicians.map((technician) => <option key={technician.id} value={technician.id}>{technician.name}</option>)}</select></label>}
        {action === "start" && <p className="inline-note"><Wrench size={16} aria-hidden="true" /> Start the assigned repair for this asset.</p>}
        {action === "resolve" && <><label>Resolution notes<textarea name="resolution" required minLength={5} maxLength={2000} /></label>
          <label>Condition after repair<select name="condition" required defaultValue=""><option value="">Choose condition</option>
            {conditions.map((condition) => <option key={condition} value={condition}>{condition[0].toUpperCase() + condition.slice(1)}</option>)}</select></label>
          <label>Next service date<input type="date" name="service" /></label></>}
        {command.error && <p className="notice danger" role="alert">{command.error}</p>}
        <button className="button primary" type="submit" disabled={command.isPending}>{command.isPending ? "Saving…" : label}</button>
      </form>}
  </Modal>;
}
