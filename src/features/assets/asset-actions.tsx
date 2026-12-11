"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Paperclip, SlidersHorizontal } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { useCommand } from "@/hooks/use-command";
import type { AssetDetail } from "./queries";

export function AttachmentEditor({ asset }: { asset: AssetDetail; }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const command = useCommand();
  async function addFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    form.set("assetId", asset.id);
    form.set("expectedVersion", String(asset.version));
    if (await command.submit("/api/v1/files", "POST", form)) { setOpen(false); router.refresh(); }
  }
  return <Modal label="Add attachment" description={`Attach a file to ${asset.tag}.`} open={open} onOpenChange={setOpen}
    trigger={<button type="button" className="button secondary"><Paperclip size={15} /> Add attachment</button>}>
    <form onSubmit={addFile} className="form-stack">
      <label>File<input name="file" required type="file" accept="image/jpeg,image/png,image/webp,application/pdf" />
          <small>JPEG, PNG, WebP or PDF, up to 5 MB.</small></label>
      {command.error && <p className="notice danger" role="alert">{command.error}</p>}
      <button type="submit" className="button primary" disabled={command.isPending}>{command.isPending ? "Checking file…" : "Attach file"}</button>
    </form>
  </Modal>;
}

export function LifecycleEditor({ asset }: { asset: AssetDetail }) {
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState("");
  const router = useRouter();
  const command = useCommand();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = new FormData(event.currentTarget);
    const result = await command.submit(`/api/v1/assets/${asset.id}/transitions`, "POST", {
      action, reason: raw.get("reason"), evidence: raw.get("evidence") || null, date: raw.get("date") || null,
      confirm: raw.get("confirm") === "on", expectedVersion: asset.version,
    });
    if (result) { setOpen(false); router.refresh(); }
  }
  return <Modal label="Change lifecycle" description={`Review the change for ${asset.tag} before saving.`} open={open}
    onOpenChange={(value) => { setOpen(value); if (value) { setAction(""); command.setError(""); } }}
    trigger={<button type="button" className="button secondary"><SlidersHorizontal size={15} /> Change lifecycle</button>}>
    <form onSubmit={save} className="form-stack">
      <label>Action<select value={action} onChange={(event) => setAction(event.target.value)} required><option value="">Choose an action</option>
        {asset.status === "Lost" ? <option value="recover">Recover asset</option>
          : asset.status === "Retired" ? <option value="dispose">Dispose asset</option>
            : <><option value="lose">Mark lost</option><option value="retire">Retire asset</option></>}
      </select></label>
      {action && <label>Reason<textarea name="reason" required maxLength={1000} /></label>}
      {(action === "lose" || action === "recover") && <label>{action === "lose" ? "Evidence" : "Inspection notes"}
        <textarea name="evidence" required minLength={3} maxLength={1000} /></label>}
      {action === "dispose" && <><label>Disposal date<input type="date" name="date" required /></label>
        <label className="check-label"><input name="confirm" type="checkbox" required /> Confirm permanent disposal</label></>}
      {command.error && <p className="notice danger" role="alert">{command.error}</p>}
      <button type="submit" className="button primary" disabled={command.isPending || !action}>{command.isPending ? "Saving…" : "Save lifecycle change"}</button>
    </form>
  </Modal>;
}
