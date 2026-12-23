"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { useCommand } from "@/hooks/use-command";
import { roleLabels, type Role } from "./roles";
import type { DirectoryRow, DirectorySection } from "./queries";
import type { FieldDefinition } from "./schema";

type Option = { id: string; name: string };
type Props = {
  section: DirectorySection; row?: DirectoryRow; departments: Option[];
  heads: (Option & { departmentId: string; appointed: boolean })[];
};
const nouns = { departments: "department", categories: "category", members: "employee" };
const capabilities: Record<Role, string> = {
  employee: "Request equipment, report faults, and book shared resources for yourself.",
  head: "Review eligible requests and manage bookings within your department.",
  manager: "Manage assets, approve custody and repairs, and view operational reports.",
  admin: "Manage the organization directory and audits, and view organization reports.",
};

export function DirectoryEditor({ section, row, departments, heads }: Props) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>(row?.role ?? "employee");
  const [department, setDepartment] = useState(row?.department_id ?? "");
  const incumbent = heads.find(h => h.departmentId === department && h.appointed);
  const [fields, setFields] = useState(row?.definitions ?? []);
  const [notice, setNotice] = useState("");
  const command = useCommand();
  const router = useRouter();
  const noun = nouns[section];

  function changeField(index: number, patch: Partial<FieldDefinition>) {
    setFields((current) => current.map((field, i) => i === index ? { ...field, ...patch } : field));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const base = { name: values.get("name"), active: !row || values.get("active") === "on" };
    const expectedVersion = row?.version;
    const payload = {
      departments: { ...base, parentId: values.get("parentId") || null, headId: values.get("headId") || null, expectedVersion },
      categories: { ...base, definitions: fields, expectedVersion },
      members: row ? { displayName: values.get("name"), active: base.active, departmentId: values.get("departmentId") || null,
        role, appointHead: values.has("appointHead"), previousHeadId: incumbent?.id ?? null, confirmRoleChange: values.get("confirmRoleChange") === "on", expectedVersion }
        : { email: values.get("email"), departmentId: values.get("departmentId") || null },
    }[section];
    const result = await command.submit(`/api/v1/${section}${row ? `/${row.id}` : ""}`, row ? "PATCH" : "POST", payload);
    if (!result) return;
    setNotice(`${row ? "Saved" : "Added"} ${noun}.`);
    setOpen(false);
    router.refresh();
  }

  return <>
    <Modal label={`${row ? "Edit" : "Add"} ${noun}`} description={row ? `Update ${row.name}.` : `Create a ${noun} record in this workspace.`}
      open={open} onOpenChange={(value) => {
        setOpen(value);
        if (value) { setDepartment(row?.department_id ?? ""); setFields(row?.definitions ?? []); setRole(row?.role ?? "employee"); command.setError(""); setNotice(""); }
      }}
      trigger={row ? <button className="icon-control" type="button" aria-label={`Edit ${row.name}`}><Pencil size={16} /></button>
        : <button className="button primary" type="button"><Plus size={17} aria-hidden="true" /> {section === "members" ? "Link verified account" : `Add ${noun}`}</button>}>
      <form className="form-stack" onSubmit={save}>
        {section === "members" && !row ? <label>Email address<input name="email" type="email" required /></label>
          : <label>Name<input name="name" defaultValue={row?.name} required minLength={2} maxLength={100} /></label>}
        {section === "departments" && <>
          <label>Parent department<select name="parentId" defaultValue={row?.parent_id ?? ""}><option value="">None</option>
            {departments.filter(({ id }) => id !== row?.id).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select></label>
          {row && <label>Department Head<select name="headId" defaultValue={row.head_id ?? ""}><option value="">Unassigned</option>
            {heads.filter(({ departmentId }) => departmentId === row.id).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select></label>}
        </>}
        {section === "members" && <label>Department<select name="departmentId" value={department} onChange={e => setDepartment(e.target.value)}><option value="">Unassigned</option>
          {departments.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select></label>}
        {section === "members" && row && <>
          <label>Role<select value={role} onChange={(event) => setRole(event.target.value as Role)}>
            {Object.entries(roleLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>
          {role === "head" && incumbent?.id !== row.id && (department ?
            <label className="check-label" key={department}><input name="appointHead" type="checkbox" defaultChecked={!incumbent} />
              Appoint as head of {departments.find(d => d.id === department)?.name}{incumbent && `, replacing ${incumbent.name}`}
            </label> : <p>Select a department to enable bookings and approvals for the team.</p>)}
          {role !== row.role && <div className="inline-note">
            <p><strong>{roleLabels[role]}</strong> {capabilities[role]}</p>
            <label className="check-label"><input name="confirmRoleChange" type="checkbox" required /> Confirm new permissions</label>
          </div>}
        </>}
        {section === "categories" && <fieldset className="field-editor"><legend>Category fields</legend>
          {fields.map((field, index) => <div className="field-definition" key={index}>
            <div className="form-grid">
              <label>Field label<input value={field.label} required onChange={(event) => {
                const label = event.target.value;
                const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 32);
                changeField(index, { label, ...(!row?.definitions?.some(d => d.key === field.key) && field.key === key(field.label) ? { key: key(label) } : {}) });
              }} /></label>
              <label>Field key<input readOnly={row?.definitions?.some(d => d.key === field.key)} value={field.key} required pattern="[a-z][a-z0-9_]{0,31}" onChange={(event) => changeField(index, { key: event.target.value })} /></label>
            </div>
            <label>Field type<select value={field.type} onChange={(event) => changeField(index, { type: event.target.value as FieldDefinition["type"], choices: [] })}>
              <option value="text">Text</option><option value="number">Number</option><option value="boolean">Yes or no</option>
              <option value="date">Date</option><option value="select">Choice</option></select></label>
            {field.type === "select" && <label>Choices, one per line<textarea defaultValue={field.choices.join("\n")}
              onChange={(event) => changeField(index, { choices: event.target.value.split("\n").map((value) => value.trim()).filter(Boolean) })} required /></label>}
            <div className="label-row"><label className="check-label"><input type="checkbox" checked={field.required}
              onChange={(event) => changeField(index, { required: event.target.checked })} /> Required</label>
              <button className="icon-control" type="button" aria-label={`Remove field ${index + 1}`} onClick={() => setFields((current) => current.filter((_, i) => i !== index))}><Trash2 size={16} /></button></div>
          </div>)}
          <button type="button" className="button secondary" onClick={() => setFields((current) => [...current, { key: "", label: "", type: "text", required: false, choices: [] }])}><Plus size={16} /> Add field</button>
        </fieldset>}
        {row && <label className="check-label"><input name="active" type="checkbox" defaultChecked={row.active} /> Active</label>}
        {Array.isArray(command.details?.blockers) && <div className="page-actions">{command.details.blockers.map(area =>
          <a key={area} className="button secondary capitalize" href={`/${area}`}>{area}</a>)}</div>}
        {command.error && <p className="notice danger" role="alert">{command.error}</p>}
        <button className="button primary" type="submit" disabled={command.isPending}>{command.isPending ? "Saving…" : row ? "Save changes" : `Add ${noun}`}</button>
      </form>
    </Modal>
    {notice && <span className="sr-only" role="status">{notice}</span>}
  </>;
}
