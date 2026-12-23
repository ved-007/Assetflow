import Link from "next/link";
import { ArrowLeftRight, ArrowUpRight, ClipboardCheck } from "lucide-react";
import { z } from "zod";
import { AssetLabel } from "@/components/patterns/asset-label";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";
import { DecisionForm, RequestForm } from "@/features/custody/custody-ui";
import { custodyData } from "@/features/custody/queries";
import { requirePageActor } from "@/server/auth/actor";
import { HttpError } from "@/server/http";

export const metadata = { title: "Custody" };
const search = z.object({
  item: z.uuid().optional(),
  action: z.enum(["return", "transfer"]).optional(),
  assetQ: z.string().trim().max(160).optional(),
  request: z.uuid().optional(),
  due: z.enum(["overdue","upcoming"]).optional(),
  type: z.enum(["transfer","allocation","return"]).optional(),
  review: z.literal("1").optional(),
  requestCursor: z.string().max(700).optional(),
  returnsCursor: z.string().max(700).optional(),
});

function withQuery(base: Record<string, string | undefined>, overrides: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...base, ...overrides })) {
    if (value) params.set(key, value);
  }
  const text = params.toString();
  return text ? `/custody?${text}` : "/custody";
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePageActor("/custody");
  const raw = await searchParams;
  const filters = search.safeParse(raw);
  if (!filters.success) return <section className="guided-panel welcome-panel"><h1>Check the custody filters</h1>
    <Link className="button secondary" href="/custody">Clear filters</Link></section>;
  const query = filters.data;
  let data: Awaited<ReturnType<typeof custodyData>>;
  try {
    data = await custodyData(actor, { ...query, review: Boolean(query.review) });
  } catch (error) {
    if (error instanceof HttpError && error.code === "INVALID_CURSOR") {
      return <section className="guided-panel welcome-panel"><h1>Check the custody page link</h1>
        <Link className="button secondary" href="/custody">Back to first page</Link></section>;
    }
    throw error;
  }
  const selected = data.assets.find((asset) => asset.id === query.item);
  const currentParams: Record<string, string | undefined> = {
    item: query.item,
    action: query.action,
    assetQ: query.assetQ,
    request: query.request,
    due: query.due,
    type: query.type,
    review: query.review,
    requestCursor: query.requestCursor,
    returnsCursor: query.returnsCursor,
  };
  return <div className="workspace-content">
    <OperationalRefresh />
    <header className="page-heading"><div><h1>Custody</h1><p className="page-intro">Allocate equipment, request a transfer, and check in returns.</p></div></header>
    <div className="operations-grid">
      <div>
        <section className="guided-panel">
          <h2>Choose an asset</h2>
          <form className="form-stack" action="/custody">
            <label>Find asset by tag, name or serial<input type="search" name="assetQ" defaultValue={query.assetQ ?? ""} placeholder="Search inventory" /></label>
            <button className="button secondary" type="submit">Search list</button>
          </form>
          <form className="form-stack" action="/custody">
            {query.assetQ && <input type="hidden" name="assetQ" value={query.assetQ} />}
            <label>Asset<select name="item" defaultValue={query.item ?? ""} required><option value="">Choose equipment</option>
              {data.assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.tag} · {asset.name}</option>)}</select></label>
            <button className="button secondary" type="submit">Review asset <ArrowUpRight size={15} aria-hidden="true" /></button>
          </form>
        </section>
        {selected && <RequestForm key={`${selected.id}:${query.action ?? ""}`} actorId={actor.id} role={actor.role} asset={selected} members={data.members} departments={data.departments} initialAction={query.action} />}
        {query.item && !selected && <p className="notice danger">That asset is unavailable for custody.</p>}
      </div>
      <div>
        <section className="operations-panel">
          <header className="section-bar"><h2><ArrowLeftRight size={17} aria-hidden="true" /> {query.review ? "Decisions for you" : "Requests"}</h2>
            {(query.request || query.type || query.review || query.requestCursor) && <Link className="button secondary" href="/custody">Show all</Link>}</header>
          {data.requests.length ? <ul className="request-list">{data.requests.map((request) => <li key={request.id}>
            <div className="label-row"><AssetLabel tag={request.tag} /><span className={`status-pill capitalize ${request.state === "approved" ? "positive" : ""}`}>{request.state}</span></div>
            <h3><Link className="asset-name-link" href={`/assets/${request.asset_id}?view=custody`}>{request.name}</Link> <span className="request-kind">· {request.type}</span></h3>
            <dl className="request-facts"><div><dt>Requester</dt><dd>{request.requester_label}</dd></div>
              <div><dt>Previous holder</dt><dd>{request.source_label ?? "Unassigned"}</dd></div>
              {request.type !== "return" && <div><dt>Recipient</dt><dd>{request.target_label}</dd></div>}
              <div><dt>Return due</dt><dd>{request.expected_return_on ?? "No due date"}</dd></div></dl>
            <p>{request.reason}</p>{request.decision_reason && <p className="inline-note">{request.decision_reason}</p>}
            {request.decision && request.can_review && <DecisionForm request={request} />}
            {request.type === "return" && request.state === "approved" && request.return_condition === "damaged" &&
              <Link className="button secondary" href={`/maintenance?asset=${request.asset_id}&report=1`}>Report damage</Link>}
          </li>)}</ul> : <div className="empty-state"><ClipboardCheck size={22} aria-hidden="true" />
            <h3>{query.review ? "No decisions awaiting you" : "No requests to show"}</h3>
            {!query.review && <p>Requested changes appear here after submission.</p>}</div>}
          {(query.requestCursor || data.nextRequests) && <div className="pagination-bar">
            {query.requestCursor && <Link className="button secondary" href={withQuery(currentParams, { requestCursor: undefined })}>First page</Link>}
            {data.nextRequests && <Link className="button secondary" href={withQuery(currentParams, { requestCursor: data.nextRequests })}>Next requests</Link>}
          </div>}
        </section>
        <section className="operations-panel returns-panel">
          <header className="section-bar"><h2>{query.due === "overdue" ? "Overdue returns" : "Upcoming returns"}</h2>
            <Link className="button secondary" href={withQuery(currentParams, { due: query.due === "overdue" ? "upcoming" : "overdue", returnsCursor: undefined })}>{query.due === "overdue" ? "Show upcoming" : "Show overdue"}</Link></header>
          {data.returns.length ? <ul className="simple-list returns-list">{data.returns.map((item) => <li key={item.asset_id}>
            <Link href={`/custody?item=${item.asset_id}&action=return`}><AssetLabel tag={item.tag} />{item.name}</Link><span>{item.holder} · {item.due_on}</span>
          </li>)}</ul> : <p className="empty-state">No {query.due === "overdue" ? "overdue" : "upcoming"} returns.</p>}
          {(query.returnsCursor || data.nextReturns) && <div className="pagination-bar">
            {query.returnsCursor && <Link className="button secondary" href={withQuery(currentParams, { returnsCursor: undefined })}>First page</Link>}
            {data.nextReturns && <Link className="button secondary" href={withQuery(currentParams, { returnsCursor: data.nextReturns })}>Next returns</Link>}
          </div>}
        </section>
      </div>
    </div>
    <p className="catalog-footer"><small>Last refreshed <time dateTime={data.refreshedAt}>{new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: actor.timezone }).format(new Date(data.refreshedAt))}</time></small></p>
  </div>;
}
