"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { Pencil, Plus } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { useCommand } from "@/hooks/use-command";
import type { FieldDefinition } from "@/features/organization/schema";
import type { AssetDetail } from "./queries";
import { conditions } from "./schema";

type Option = { id: string; name: string };
type Choices = { categories: (Option & { definitions: FieldDefinition[] })[]; departments: Option[] };
type Fields = { name: string; serial: string; categoryId: string; departmentId: string; location: string; condition: string;
  acquiredOn: string; mode: string; cost: string; serviceDueOn: string; retireOn: string };
type Props = { asset?: AssetDetail; options: Choices; currency: string; suffix: string };

function initial(asset?: AssetDetail): Fields {
  return {
    name: asset?.name ?? "", serial: asset?.serial ?? "", categoryId: asset?.category_id ?? "",
    departmentId: asset?.home_department_id ?? "", location: asset?.location ?? "", condition: asset?.condition ?? "good",
    acquiredOn: asset?.acquired_on ?? "", mode: asset?.bookable ? "shared" : "custody",
    cost: asset?.cost_minor ? (Number(asset.cost_minor) / 100).toFixed(2) : "",
    serviceDueOn: asset?.service_due_on ?? "", retireOn: asset?.retire_on ?? "",
  };
}

export function AssetEditor({ asset, options, currency, suffix }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState(asset?.category_id ?? "");
  const [fields, setFields] = useState(asset?.custom_values ?? {});
  const command = useCommand();
  const { register, handleSubmit, reset } = useForm<Fields>({ defaultValues: initial(asset) });
  const definitions = options.categories.find(({ id }) => id === category)?.definitions ?? [];

  async function save(values: Fields) {
    if (definitions.some(({ key, required }) => required && !(key in fields))) {
      command.setError("Complete the required category fields.");
      return;
    }
    const payload = {
      name: values.name, serial: values.serial, categoryId: values.categoryId, departmentId: values.departmentId || null,
      location: values.location, condition: values.condition, acquiredOn: values.acquiredOn,
      bookable: values.mode === "shared", costMinor: values.cost ? Math.round(Number(values.cost) * 100) : null,
      serviceDueOn: values.serviceDueOn || null, retireOn: values.retireOn || null, fields, expectedVersion: asset?.version,
    };
    const result = await command.submit<{ id: string }>(`/api/v1/assets${asset ? `/${asset.id}` : ""}`, asset ? "PATCH" : "POST", payload);
    if (!result) return;
    setOpen(false);
    if (!asset) router.push(`/assets/${result.id}${suffix}`);
    router.refresh();
  }

  function fieldValue(key: string, value?: boolean | string | number) {
    setFields((previous) => {
      const next = { ...previous };
      if (value === undefined || value === "") delete next[key];
      else next[key] = value;
      return next;
    });
  }

  return <Modal label={asset ? "Edit asset" : "Register asset"} description={asset ? `Update ${asset.tag}.` : "AssetFlow assigns the asset tag after registration."}
    open={open} onOpenChange={(value) => {
      setOpen(value);
      if (value) { reset(initial(asset)); setCategory(asset?.category_id ?? ""); setFields(asset?.custom_values ?? {}); command.setError(""); }
    }} trigger={<button className={`button ${asset ? "secondary" : "primary"}`} type="button">
      {asset ? <Pencil size={16} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}{asset ? "Edit asset" : "Register asset"}
    </button>}>
    <form className="form-stack" onSubmit={handleSubmit(save)}>
      <label>Asset name<input required maxLength={120} {...register("name")} /></label>
      <div className="form-grid">
        <label>Category<select required {...register("categoryId", { onChange: (event) => { setCategory(event.target.value); setFields({}); } })}>
          <option value="">Choose a category</option>{options.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Serial number<input maxLength={100} {...register("serial")} /></label>
        <label>Location<input required maxLength={120} {...register("location")} /></label>
        <label>Home department<select {...register("departmentId")}><option value="">Unassigned</option>
          {options.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Condition<select {...register("condition")}>{conditions.map((item) => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}</select></label>
        <label>Management mode<select {...register("mode")}><option value="custody">Custody</option><option value="shared">Shared resource</option></select></label>
        <label>Acquisition date<input type="date" required {...register("acquiredOn")} /></label>
        <label>Acquisition cost ({currency})<input type="number" min="0" max="9999999999.99" step=".01" {...register("cost")} /></label>
        <label>Next service<input type="date" {...register("serviceDueOn")} /></label>
        <label>Planned retirement<input type="date" {...register("retireOn")} /></label>
      </div>
      {definitions.length > 0 && <fieldset className="field-editor"><legend>Category fields</legend>
        {definitions.map((definition) => <label key={definition.key}>{definition.label}
          {definition.type === "boolean" ? <select value={definition.key in fields ? String(fields[definition.key]) : ""}
            onChange={(event) => fieldValue(definition.key, event.target.value ? event.target.value === "true" : undefined)} required={definition.required}>
            <option value="">Choose</option><option value="true">Yes</option><option value="false">No</option></select>
            : definition.type === "select" ? <select value={String(fields[definition.key] ?? "")}
              onChange={(event) => fieldValue(definition.key, event.target.value)} required={definition.required}>
              <option value="">Choose</option>{definition.choices.map((choice) => <option key={choice}>{choice}</option>)}</select>
              : <input type={definition.type === "date" ? "date" : definition.type === "number" ? "number" : "text"}
                step={definition.type === "number" ? "any" : undefined} required={definition.required} maxLength={500}
                value={String(fields[definition.key] ?? "")}
                onChange={(event) => fieldValue(definition.key, definition.type === "number" && event.target.value ? event.target.valueAsNumber : event.target.value)} />}
        </label>)}
      </fieldset>}
      {command.error && <p className="notice danger" role="alert">{command.error}</p>}
      {options.categories.length === 0 && <p className="inline-note">An Admin needs to add a category before you can register an asset.</p>}
      <button type="submit" className="button primary" disabled={command.isPending || !options.categories.length}>
        {command.isPending ? "Saving…" : asset ? "Save asset changes" : "Register asset"}
      </button>
    </form>
  </Modal>;
}
