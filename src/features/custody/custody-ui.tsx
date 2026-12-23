"use client";

import { ArrowRight, ClipboardCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AssetLabel } from "@/components/patterns/asset-label";
import { Modal } from "@/components/ui/dialog";
import { useCommand } from "@/hooks/use-command";
import { conditions } from "@/features/assets/schema";
import type { CustodyAsset, PersonChoice, RequestDisplay } from "./queries";
import type { Role } from "@/features/organization/roles";

type Choice = { id: string; name: string };

export function RequestForm({ asset, actorId, role, members, departments, initialAction }: {
  asset: CustodyAsset; actorId: string; role: Role; members: PersonChoice[]; departments: Choice[]; initialAction?: "return" | "transfer";
}) {
  const router = useRouter();
  const command = useCommand();
  const [notice, setNotice] = useState("");
  const defaultKind = asset.own ? (initialAction === "transfer" ? "transfer" : "return") : asset.assignment_id ? "transfer" : role === "manager" ? "allocate" : "allocation";
  const [choice, setKind] = useState(defaultKind);
  const handoffMembers = members.filter((member) => member.id !== actorId);
  const canHandoff = handoffMembers.length > 0 || (role === "manager" && departments.length > 0);
  const kind = asset.own
    ? (choice === "transfer" && canHandoff ? "transfer" : "return")
    : asset.assignment_id ? "transfer" : role === "manager" ? choice : "allocation";
  const recipientMembers = asset.own
    ? handoffMembers
    : role === "employee" ? members.filter((member) => member.id === actorId) : members;
  const recipientDepartments = asset.own && role !== "manager" ? [] : departments;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const [targetType, targetId] = String(form.get("recipient") ?? "").split(":");
    const data = { assetId: asset.id, targetMemberId: targetType === "member" ? targetId : null,
      targetDepartmentId: targetType === "department" ? targetId : null, dueOn: form.get("dueOn") || null,
      reason: form.get("reason"), expectedVersion: asset.version };
    const payload = kind === "allocate" ? data : { ...data, type: kind, sourceAssignmentId: asset.assignment_id };
    const result = await command.submit<{ staffingWarning?: boolean }>(kind === "allocate" ? "/api/v1/assignments" : "/api/v1/custody-requests", "POST", payload);
    if (!result) return;
    setNotice(result.staffingWarning ? "Request saved. No eligible reviewer is currently available." :
      kind === "allocate" ? `${asset.tag} was allocated.` :
      asset.own && kind === "transfer" ? "Handoff request sent for independent approval." : "Request sent for review.");
    router.refresh();
  }

  const submission = asset.own && kind === "transfer"
    ? "Request handoff"
    : kind === "transfer" ? "Request transfer" : kind === "return" ? "Request return" : kind === "allocate" ? "Allocate asset" : "Request allocation";
  return <section className="guided-panel custody-form">
    <div className="label-row"><AssetLabel tag={asset.tag} /><span className="status-pill">{asset.assignment_id ? "Allocated" : "Available"}</span></div>
    <h2>{asset.name}</h2>
    <p className="page-intro">{asset.holder ? `Currently held by ${asset.holder}${asset.department ? ` · ${asset.department}` : ""}` : "Ready for allocation."}</p>
    {asset.own ? <form className="form-stack" onSubmit={save}>
      <label>Action<select value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="return">Request return</option>
        {canHandoff && <option value="transfer">Start handoff</option>}
      </select></label>
      {kind === "return" ? <>
        <p className="inline-note">An independent Asset Manager must confirm check-in once the equipment is returned.</p>
        <label>Return reason<textarea name="reason" minLength={3} maxLength={1000} required /></label>
      </> : <>
        <p className="inline-note">Choose a permitted recipient. An independent reviewer must approve before custody transfers.</p>
        <label>Recipient<select name="recipient" defaultValue="" required>
          <option value="">Choose an employee{recipientDepartments.length ? " or department" : ""}</option>
          {recipientMembers.map((member) => <option key={member.id} value={`member:${member.id}`}>{member.name}{member.department ? ` · ${member.department}` : ""}</option>)}
          {recipientDepartments.map((department) => <option key={department.id} value={`department:${department.id}`}>{department.name} (department)</option>)}
        </select></label>
        <label>Expected return date<input type="date" name="dueOn" /></label>
        <label>Reason<textarea name="reason" minLength={3} maxLength={1000} required /></label>
      </>}
      {!canHandoff && <p className="inline-note">No other eligible teammates are in your department. Ask the next recipient to request this item instead.</p>}
      <p role="status" className={notice ? "notice" : "sr-only"}>{notice}</p>
      {command.error && <p className="notice danger" role="alert">{command.error}</p>}
      <button type="submit" className="button primary" disabled={command.isPending}>{command.isPending ? "Saving…" : submission}<ArrowRight size={16} aria-hidden="true" /></button>
    </form> : <form className="form-stack" onSubmit={save}>
      {!asset.assignment_id && role === "manager" && <label>Action<select value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="allocate">Allocate directly</option><option value="allocation">Request allocation</option>
      </select></label>}
      {kind !== "return" && <><label>Recipient<select name="recipient" defaultValue={kind === "allocate" ? "" : `member:${actorId}`} required>
        <option value="">Choose an employee or department</option>
        {recipientMembers.map((member) => <option key={member.id} value={`member:${member.id}`}>{member.name}{member.department ? ` · ${member.department}` : ""}</option>)}
        {recipientDepartments.map((department) => <option key={department.id} value={`department:${department.id}`}>{department.name} (department)</option>)}
      </select></label>
      <label>Expected return date<input type="date" name="dueOn" /></label></>}
      <label>Reason<textarea name="reason" minLength={3} maxLength={1000} required /></label>
      <p role="status" className={notice ? "notice" : "sr-only"}>{notice}</p>
      {command.error && <p className="notice danger" role="alert">{command.error}</p>}
      <button type="submit" className="button primary" disabled={command.isPending}>{command.isPending ? "Saving…" : submission}<ArrowRight size={16} /></button>
    </form>}
  </section>;
}

export function DecisionForm({ request }: { request: RequestDisplay }) {
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState("approve");
  const [notice, setNotice] = useState("");
  const router = useRouter();
  const command = useCommand();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const result = await command.submit<{ state: string; offerRepair: boolean }>(`/api/v1/custody-requests/${request.id}/decision`, "POST", {
      decision, reason: form.get("reason") || null, condition: form.get("condition") || null,
      notes: form.get("notes") || null, expectedVersion: request.version,
    });
    if (result) { setOpen(false); setNotice(`Request ${result.state}.`); router.refresh(); }
  }

  return <>
    <Modal label={`Review ${request.tag}`} description={`${request.requester_label} requested ${request.type === "allocation" ? "an allocation" : `a ${request.type}`}.`}
      open={open} onOpenChange={setOpen} trigger={<button type="button" className="button secondary"><ClipboardCheck size={16} /> Review request</button>}>
      <form className="form-stack" onSubmit={save}>
        <label>Decision<select value={decision} onChange={(event) => setDecision(event.target.value)}>
          <option value="approve">{request.type === "return" ? "Approve check-in" : "Approve request"}</option>
          <option value="reject">Reject request</option>
        </select></label>
        {decision === "reject" && <label>Rejection reason<textarea name="reason" minLength={3} maxLength={1000} required /></label>}
        {request.type === "return" && decision === "approve" && <>
          <label>Check-in condition<select name="condition" required defaultValue=""><option value="">Choose condition</option>
            {conditions.map((condition) => <option key={condition} value={condition}>{condition[0].toUpperCase() + condition.slice(1)}</option>)}
          </select></label><label>Check-in notes<textarea name="notes" maxLength={1500} required /></label>
        </>}
        {command.error && <p className="notice danger" role="alert">{command.error}</p>}
        <button type="submit" className="button primary" disabled={command.isPending}>{command.isPending ? "Saving…" : "Save decision"}</button>
      </form>
    </Modal>
    <span className="sr-only" role="status">{notice}</span>
  </>;
}
