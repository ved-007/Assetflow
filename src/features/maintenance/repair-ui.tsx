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

export function ReportIssue({ assets, initialAsset, autoOpen = false, hasMoreAssets = false }: {
  assets: RepairAsset[]; initialAsset?: string; autoOpen?: boolean; hasMoreAssets?: boolean;
}) {
  const [open, setOpen] = useState(autoOpen);
  const [selectedAssetId, setSelectedAssetId] = useState(initialAsset ?? "");
  const [chosenAsset, setChosenAsset] = useState<RepairAsset | null>(() => assets.find((item) => item.id === initialAsset) ?? null);
  const [assetQuery, setAssetQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [searchedAssets, setSearchedAssets] = useState<RepairAsset[] | null>(null);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const router = useRouter();
  const command = useCommand();
  const upload = useCommand();
  const [stored, setStored] = useState<{ id: string; assetId: string; fingerprint: string } | null>(null);

  function handleAssetQueryChange(value: string) {
    setAssetQuery(value);
    if (!value.trim()) {
      setAppliedQuery("");
      setSearchedAssets(null);
      setSearchHasMore(false);
      setSearching(false);
      setSearchError("");
    }
  }

  useEffect(() => {
    const term = assetQuery.trim();
    if (!term || term === appliedQuery) return;
    const timer = window.setTimeout(() => {
      setSearchError("");
      setSearching(true);
      setAppliedQuery(term);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [assetQuery, appliedQuery]);

  useEffect(() => {
    if (!appliedQuery) return;
    const controller = new AbortController();
    void fetch(`/api/v1/repairs?${new URLSearchParams({ assetQ: appliedQuery, limit: "1" })}`, { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (response.ok) {
          setSearchedAssets(Array.isArray(result.assets) ? result.assets : []);
          setSearchHasMore(Boolean(result.hasMoreAssets));
          setSearchError("");
        } else {
          setSearchError(result?.error?.message ?? "Couldn’t search assets.");
        }
        setSearching(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setSearchError("Couldn’t search assets. Try again.");
        setSearching(false);
      });
    return () => controller.abort();
  }, [appliedQuery]);

  const baseAssets = appliedQuery && searchedAssets !== null ? searchedAssets : assets;
  const knownSelection = baseAssets.find((item) => item.id === selectedAssetId)
    ?? assets.find((item) => item.id === selectedAssetId)
    ?? (chosenAsset?.id === selectedAssetId ? chosenAsset : null);
  const options = knownSelection && !baseAssets.some((item) => item.id === knownSelection.id)
    ? [knownSelection, ...baseAssets]
    : baseAssets;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const asset = options.find((item) => item.id === fields.get("asset"));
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
    if (result) {
      setOpen(false);
      setStored(null);
      handleAssetQueryChange("");
      router.push(`/maintenance?repair=${result.id}`);
      router.refresh();
    }
  }

  return <Modal label="Report an issue" description="Describe the fault and how urgently it needs attention." open={open} onOpenChange={setOpen}
    trigger={<button className="button primary" type="button"><Plus size={17} aria-hidden="true" /> Report issue</button>}>
    <form className="form-stack" onSubmit={save}>
      <label>Find asset by tag, name or serial
        <input type="search" value={assetQuery} onChange={(event) => handleAssetQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            const term = assetQuery.trim();
            if (!term) handleAssetQueryChange("");
            else if (term !== appliedQuery) { setSearchError(""); setSearching(true); setAppliedQuery(term); }
          }}
          placeholder="Search inventory" />
      </label>
      <label>Asset<select name="asset" value={selectedAssetId} onChange={(event) => {
        const nextId = event.target.value;
        setSelectedAssetId(nextId);
        setChosenAsset(options.find((item) => item.id === nextId) ?? null);
      }} required><option value="">Choose equipment</option>
        {options.map((asset) => <option value={asset.id} key={asset.id}>{asset.tag} · {asset.name}</option>)}</select></label>
      {searching && <p role="status">Searching assets…</p>}
      {searchError && <p className="notice danger" role="alert">{searchError}</p>}
      {!searching && !searchError && appliedQuery && searchedAssets !== null && !searchedAssets.length &&
        <p role="status">No matching assets found.</p>}
      {!searching && !searchError && (appliedQuery ? searchHasMore : hasMoreAssets) &&
        <small role="status">Showing first 100 matching assets. Refine your search to narrow results.</small>}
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
      : { action: "approve", confirmed: confirm, expectedVersion: repair.version, affected: view?.map(({ id, version }) => ({ id, version })) ?? [] });
    if (result) { router.refresh(); setError(""); }
    else { setImpacts(view); setConfirm(false); }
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
          <input type="checkbox" required checked={confirm} onChange={(event) => setConfirm(event.target.checked)} /> Confirm the booking changes
        </label>
      </div> : view && <p className="inline-note">No current or future bookings are affected.</p>}
    </>}
    {(command.error || error) && <p className="notice danger" role="alert">{command.error || error}</p>}
    <button className="button primary" type="submit" disabled={command.isPending || !reject && !view}>{command.isPending ? "Saving…" : reject ? "Reject repair" : "Approve repair"}</button>
  </form>;
}

export function RepairAction({ repair, role, actorId, technicians, timezone, reassign = false }: {
  reassign?: boolean; repair: RepairDisplay; role: Role; actorId: string; technicians: { id: string; name: string }[]; timezone: string;
}) {
  const [open, setOpen] = useState(false);
  const command = useCommand();
  const router = useRouter();
  const action = reassign ? "assign" : role === "manager" && repair.reporter_id !== actorId && repair.state === "pending" ? "review"
    : role === "manager" && repair.state === "approved" ? "assign"
      : repair.technician_id === actorId && repair.state === "assigned" ? "start"
        : repair.technician_id === actorId && repair.state === "in_progress" ? "resolve" : null;
  const replacement = !reassign && role === "manager" && ["assigned","in_progress"].includes(repair.state)
    ? <RepairAction repair={repair} role={role} actorId={actorId} technicians={technicians} timezone={timezone} reassign /> : null;
  if (!action) return replacement;
  const label = { review: "Review report", assign: reassign ? "Replace technician" : "Assign technician", start: "Start repair", resolve: "Resolve repair" }[action];

  return <>{replacement}<Modal label={label} description={`${repair.tag} · ${repair.name}`} open={open} onOpenChange={setOpen}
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
          {technicians.filter(t => t.id !== repair.technician_id).map((technician) => <option key={technician.id} value={technician.id}>{technician.name}</option>)}</select></label>}
        {action === "start" && <p className="inline-note"><Wrench size={16} aria-hidden="true" /> Start the assigned repair for this asset.</p>}
        {action === "resolve" && <><label>Resolution notes<textarea name="resolution" required minLength={5} maxLength={2000} /></label>
          <label>Condition after repair<select name="condition" required defaultValue=""><option value="">Choose condition</option>
            {conditions.map((condition) => <option key={condition} value={condition}>{condition[0].toUpperCase() + condition.slice(1)}</option>)}</select></label>
          <label>Next service date<input type="date" name="service" /></label></>}
        {command.error && <p className="notice danger" role="alert">{command.error}</p>}
        <button className="button primary" type="submit" disabled={command.isPending}>{command.isPending ? "Saving…" : label}</button>
      </form>}
  </Modal></>;
}
