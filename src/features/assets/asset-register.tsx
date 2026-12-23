import Link from "next/link";
import Image from "next/image";
import { ClipboardList, Download, Package, SlidersHorizontal } from "lucide-react";
import { AssetLabel } from "@/components/patterns/asset-label";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";
import { AssetEditor } from "./asset-editor";
import { AttachmentEditor, LifecycleEditor } from "./asset-actions";
import { ScanAsset } from "./scan";
import { CloseDetails, RestoreAssetFocus } from "./details-focus";
import { assignmentHistory } from "@/features/custody/queries";
import { maintenanceData } from "@/features/maintenance/queries";
import { repairLabels } from "@/features/maintenance/schema";
import { assetRegisterData, getAsset } from "./queries";
import { assetFilters, assetStates } from "./schema";
import type { Actor } from "@/server/auth/actor";
import { HttpError } from "@/server/http";

type UrlFilters = Record<string, string | string[] | undefined>;
const tabs = ["Overview", "Files", "Custody", "Repairs", "Timeline"];
const dateText = (value: string, timeZone: string) => new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone,
}).format(new Date(value));
const dictionary: Record<string, string> = {
  "asset.registered": "Registered", "asset.updated": "Asset details updated", "asset.lose": "Marked lost",
  "asset.recover": "Recovered", "asset.retire": "Retired", "asset.dispose": "Disposed", "asset.attachment_added": "Attachment added",
};

export async function AssetRegister({ actor, params, id }: { actor: Actor; params: UrlFilters; id?: string }) {
  const filtered = Object.fromEntries(Object.entries(params).filter(([, value]) => typeof value === "string" && value !== ""));
  const activeView = typeof params.view === "string" && tabs.some((item) => item.toLowerCase() === params.view) ? params.view : "overview";
  delete filtered.view;
  const query = assetFilters.safeParse(filtered);
  if (!query.success) return <InvalidFilters />;
  const suffix = Object.keys(filtered).length ? `?${new URLSearchParams(filtered as Record<string, string>)}` : "";
  const values = query.data;
  let register: Awaited<ReturnType<typeof assetRegisterData>>;
  try { register = await assetRegisterData(actor, values); }
  catch (error) { if (error instanceof HttpError && error.code === "INVALID_CURSOR") return <InvalidFilters />; throw error; }
  const { result, options } = register;
  const detail = id ? await getAsset(actor, id) : null;
  const manager = actor.role === "manager";
  const activeFilters = [values.category, values.status, values.department, values.location, values.sort !== "tag" ? values.sort : undefined].filter(Boolean).length;
  const custodyHistory = detail && activeView === "custody" ? await assignmentHistory(actor, detail.asset.id) : [];
  const repairHistory = detail && activeView === "repairs" ? (await maintenanceData(actor, { asset: detail.asset.id })).repairs : [];
  const cardAction = (row: (typeof result.rows)[number]) => {
    const unavailable = ["Lost", "Retired", "Disposed", "Under Maintenance"].includes(row.status);
    if (!row.bookable && !unavailable) {
      return row.current_holder
        ? { label: "Request return", href: `/custody?item=${row.id}&action=return` }
        : { label: "Custody", href: `/custody?item=${row.id}` };
    }
    if (row.bookable && !unavailable) return { label: "Book", href: `/bookings?asset=${row.id}` };
    return { label: "View", href: `/assets/${row.id}${suffix}` };
  };
  return <div className="workspace-content inventory-content"><OperationalRefresh />{!id && <RestoreAssetFocus />}
    <div className={id ? "catalog-behind-panel" : ""}>
      <header className="page-heading"><div><h1>Assets</h1><p className="page-intro">Find equipment by label, serial, or location.</p></div>
        <div className="page-actions"><ScanAsset />{manager && <AssetEditor options={options} currency={actor.currency} suffix={suffix} />}</div>
      </header>
      <form className="catalog-filter" action="/assets">
        <div className="catalog-search-row">
          <label>Search assets<input type="search" name="q" defaultValue={values.q} placeholder="Tag, name or serial" /></label>
          <button className="button secondary" type="submit">Apply filters</button>
        </div>
        <details className="catalog-filter-drawer" open={activeFilters > 0 || undefined}>
          <summary className="button secondary"><SlidersHorizontal size={15} aria-hidden="true" /> Filters{activeFilters > 0 ? ` (${activeFilters})` : ""}</summary>
          <div className="catalog-filter-fields">
            <label>Category<select name="category" defaultValue={values.category ?? ""}><option value="">All categories</option>
              {options.categories.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}</select></label>
            <label>Status<select name="status" defaultValue={values.status ?? ""}><option value="">All statuses</option>
              {assetStates.map((state) => <option key={state}>{state}</option>)}</select></label>
            <label>Department<select name="department" defaultValue={values.department ?? ""}><option value="">All departments</option>
              {options.departments.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}</select></label>
            <label>Location<input name="location" defaultValue={values.location} placeholder="Any location" /></label>
            <label>Sort<select name="sort" defaultValue={values.sort}><option value="tag">Tag</option><option value="name">Name</option></select></label>
            <div className="catalog-filter-actions">
              <button className="button primary" type="submit">Apply</button>
              {activeFilters > 0 && <Link className="button secondary" href={values.q ? `/assets?q=${encodeURIComponent(values.q)}` : "/assets"}>Clear</Link>}
            </div>
          </div>
        </details>
      </form>
      <div className="table-panel"><table className="data-table inventory-table">
        <thead><tr>{["Tag", "Name", "Category", "Holder", "Condition", "Status", "Location"].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
        <tbody>{result.rows.map((row) => <tr key={row.id} data-current={id === row.id}>
          <th scope="row"><Link className="table-link" id={`asset-trigger-${row.id}`} href={`/assets/${row.id}${suffix}`} aria-label={`Open ${row.tag} ${row.name}`}><AssetLabel tag={row.tag} /></Link></th>
          <td><Link className="table-link" href={`/assets/${row.id}${suffix}`}>{row.name}</Link></td><td>{row.category}</td>
          <td>{row.holder ?? "—"}</td><td className="capitalize">{row.condition}</td>
          <td><span className={`status-pill ${row.status === "Available" ? "positive" : ""}`}>{row.status}</span></td><td>{row.location}</td>
        </tr>)}</tbody></table>
        {result.rows.length > 0 && <ul className="asset-card-list" aria-label="Assets list">{result.rows.map((row) => {
          const action = cardAction(row);
          return <li key={row.id} data-current={id === row.id}>
            <div className="asset-card-top">
              <AssetLabel tag={row.tag} />
              <span className={`status-pill ${row.status === "Available" ? "positive" : ""}`}>{row.status}</span>
            </div>
            <Link className="asset-card-title" href={`/assets/${row.id}${suffix}`} aria-label={`Open ${row.tag} ${row.name}`}>{row.name}</Link>
            <div className="asset-card-bottom">
              <p className="asset-card-meta">{row.holder ? `Assigned to ${row.holder}` : row.bookable ? "Shared resource" : "Unassigned"} · {row.location}</p>
              <Link className="button secondary asset-card-action" href={action.href}>{action.label}</Link>
            </div>
          </li>;
        })}</ul>}
        {!result.rows.length && <div className="empty-state"><Package size={25} aria-hidden="true" />
          <h2>{suffix ? "No matching assets" : "No assets yet"}</h2>
          <p>{suffix ? "Clear the filters or search for a different label." : manager ? "Register equipment to start tracking it here." : "When equipment is registered it will appear here."}</p>
          {suffix && <Link href="/assets" className="button secondary">Clear filters</Link>}
        </div>}
      </div>
      <div className="catalog-footer"><small>Last refreshed <time dateTime={result.refreshedAt}>{dateText(result.refreshedAt, actor.timezone)}</time></small>
        {result.next && <Link className="button secondary" href={`/assets?${new URLSearchParams({ ...filtered as Record<string, string>, cursor: result.next })}`}>Next page</Link>}
      </div>
    </div>
    {id && <section className="asset-drawer" aria-labelledby="asset-title">
      <header className="asset-drawer-header"><div>{detail && <AssetLabel tag={detail.asset.tag} />}<h2 id="asset-title">{detail?.asset.name ?? "Asset unavailable"}</h2></div>
        <CloseDetails assetId={id} href={`/assets${suffix}`} />
      </header>
      {detail ? <>
        <div className="drawer-status"><span className="status-pill">{detail.asset.status}</span>
          {detail.asset.next_booking && <span>Next reserved {dateText(detail.asset.next_booking, actor.timezone)}</span>}
        </div>
        <nav className="view-tabs drawer-tabs" aria-label="Asset details">{tabs.map((tab) =>
          <Link key={tab} aria-current={tab.toLowerCase() === activeView ? "page" : undefined} scroll={false}
            href={`/assets/${id}?${new URLSearchParams({ ...filtered as Record<string, string>, view: tab.toLowerCase() })}`}>{tab}</Link>)}</nav>
        {activeView === "overview" && <>
          <dl className="detail-facts">
            <div><dt>Category</dt><dd>{detail.asset.category}</dd></div><div><dt>Location</dt><dd>{detail.asset.location}</dd></div>
            <div><dt>Home department</dt><dd>{detail.asset.department ?? "Unassigned"}</dd></div><div><dt>Condition</dt><dd className="capitalize">{detail.asset.condition}</dd></div>
            <div><dt>Management mode</dt><dd>{detail.asset.bookable ? "Shared resource" : "Custody"}</dd></div><div><dt>Serial number</dt><dd>{detail.asset.serial ?? "—"}</dd></div>
            <div><dt>Acquired</dt><dd>{detail.asset.acquired_on}</dd></div><div><dt>Next service</dt><dd>{detail.asset.service_due_on ?? "—"}</dd></div>
            {detail.asset.cost_minor !== null && <div><dt>Acquisition cost</dt><dd>{new Intl.NumberFormat("en-IN", { style: "currency", currency: detail.asset.currency }).format(Number(detail.asset.cost_minor) / 100)}</dd></div>}
            {Object.entries(detail.asset.custom_values).map(([key, value]) => <div key={key}>
              <dt>{detail.asset.field_definitions.find((field) => field.key === key)?.label ?? key.replaceAll("_", " ")}</dt>
              <dd>{typeof value === "boolean" ? value ? "Yes" : "No" : String(value)}</dd></div>)}
          </dl>
          {manager && detail.asset.status !== "Disposed" && <div className="page-actions drawer-actions">
            <AssetEditor key={detail.asset.version} asset={detail.asset} options={options} currency={actor.currency} suffix={suffix} /><LifecycleEditor asset={detail.asset} />
          </div>}
          <div className="qr-label"><Image src={`/api/v1/assets/${id}/label`} alt={`QR code for ${detail.asset.tag}`} width={96} height={96} unoptimized />
            <div><AssetLabel tag={detail.asset.tag} /><p>Scan to open this asset in AssetFlow.</p></div>
          </div>
        </>}
        {activeView === "files" && <section className="drawer-section"><h3>Files</h3>
          {detail.files.length ? <ul className="simple-list">{detail.files.map((file) => <li key={file.id}>
            <a href={`/api/v1/files/${file.id}`}><Download size={16} aria-hidden="true" />{file.filename}</a>
          </li>)}</ul> : <p>No files available.</p>}
          {manager && detail.asset.status !== "Disposed" && <AttachmentEditor asset={detail.asset} />}
        </section>}
        {activeView === "custody" && <section className="drawer-section">
          <h3>Current custody</h3><p>{detail.asset.holder ?? (detail.asset.status === "Allocated" ? "Assigned" : "No current holder")}</p>
          {!detail.asset.bookable && !["Lost","Retired","Disposed"].includes(detail.asset.status) && <Link className="button secondary" href={`/custody?item=${detail.asset.id}`}>Open custody record</Link>}
          {custodyHistory.length > 0 && <ol className="activity-list">{custodyHistory.map((entry) => <li key={entry.id}>
            <ClipboardList size={17} aria-hidden="true" /><div><strong>{entry.holder}{entry.department ? ` · ${entry.department}` : ""}</strong>
              <p>{dateText(entry.starts_at, actor.timezone)} — {entry.ended_at ? dateText(entry.ended_at, actor.timezone) : "Current"}</p></div>
          </li>)}</ol>}
        </section>}

        {activeView === "repairs" && <section className="drawer-section"><h3>Repairs</h3>
          {repairHistory.length ? <ul className="simple-list">{repairHistory.map((repair) => <li key={repair.id}>
            <Link href={`/maintenance?repair=${repair.id}&view=list`}>{repairLabels[repair.state]} · {repair.description}</Link>
          </li>)}</ul> : <p>No repairs in your scope.</p>}
          {!["Disposed","Retired","Lost"].includes(detail.asset.status) && <Link className="button secondary" href={`/maintenance?asset=${id}&report=1`}>Report issue</Link>}
        </section>}
        {activeView === "timeline" && <section className="drawer-section"><h3>Timeline</h3>
          {detail.history.length ? <ol className="activity-list">{detail.history.map((event) => <li key={event.id}>
            <ClipboardList size={17} aria-hidden="true" /><div><strong>{dictionary[event.action] ?? event.action}</strong>
              <p>{event.actor_label} · {dateText(event.occurred_at, actor.timezone)}</p>
              {(actor.role === "manager" || actor.role === "admin") && ["asset.lose", "asset.recover", "asset.retire", "asset.dispose"].includes(event.action) && <>
                {typeof event.changes.reason === "string" && <p>Reason: {event.changes.reason}</p>}
                {typeof event.changes.evidence === "string" && <p>{event.action === "asset.recover" ? "Inspection" : "Evidence"}: {event.changes.evidence}</p>}
                {typeof event.changes.date === "string" && <p>Date: {event.changes.date}</p>}
              </>}
            </div>
          </li>)}</ol> : <p>No visible changes have been recorded for this asset.</p>}
        </section>}
      </> : <div className="drawer-section"><p>Open an asset from your current workspace to see its details.</p></div>}
    </section>}
  </div>;
}

function InvalidFilters() {
  return <section className="guided-panel welcome-panel" role="alert"><h1>Check the asset filters</h1><p>The current search or page is no longer valid.</p>
    <Link className="button secondary" href="/assets">Clear filters</Link></section>;
}
