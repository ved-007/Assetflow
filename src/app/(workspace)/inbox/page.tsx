import Link from "next/link";
import { Bell, CalendarClock, ClipboardCheck, Info, TriangleAlert } from "lucide-react";
import { inbox, inboxFilter, type InboxFilter } from "@/features/inbox/queries";
import { MarkRead } from "@/features/inbox/read-button";
import { requirePageActor } from "@/server/auth/actor";
import { HttpError } from "@/server/http";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";

export const metadata = { title: "Inbox" };
const icons = { info: Info, alert: TriangleAlert, approval: ClipboardCheck, booking: CalendarClock };
const filters: Record<InboxFilter, string> = { all: "All", unread: "Unread", alert: "Alerts", approval: "Approvals", booking: "Bookings" };

function inboxHref(filter: InboxFilter, cursor?: string) {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("filter", filter);
  if (cursor) params.set("cursor", cursor);
  const text = params.toString();
  return text ? `/inbox?${text}` : "/inbox";
}

export default async function Page({ searchParams }: { searchParams: Promise<{ filter?: string; cursor?: string }> }) {
  const actor = await requirePageActor("/inbox");
  const params = await searchParams;
  const filter = inboxFilter(params.filter);
  const cursor = typeof params.cursor === "string" && params.cursor ? params.cursor : undefined;
  let data: Awaited<ReturnType<typeof inbox>>;
  try {
    data = await inbox(actor, filter, { cursor });
  } catch (error) {
    if (error instanceof HttpError && error.code === "INVALID_CURSOR") {
      return <section className="guided-panel welcome-panel" role="alert"><h1>Check the inbox page link</h1>
        <Link className="button secondary" href={inboxHref(filter)}>Back to first page</Link></section>;
    }
    throw error;
  }
  return <div className="workspace-content">
    <OperationalRefresh />
    <header className="page-heading"><div><h1>Inbox</h1><p className="page-intro">{data.unread} unread {data.unread === 1 ? "notification" : "notifications"}.</p></div></header>
    <nav className="view-tabs" aria-label="Inbox filters">{(Object.entries(filters) as [InboxFilter, string][]).map(([key, name]) =>
      <Link key={key} href={inboxHref(key)} aria-current={filter === key ? "page" : undefined}>{name}</Link>)}</nav>
    <section className="operations-panel inbox-panel">
      {data.rows.length ? <ul className="inbox-list">{data.rows.map((notification) => {
        const Icon = notification.kind === "all" ? Info : icons[notification.kind];
        return <li key={notification.id} data-unread={!notification.read_at}>
          <span className="specimen-icon"><Icon size={19} aria-hidden="true" /></span>
          <div className="notification-text"><h2><Link href={notification.href}>{notification.title}</Link></h2>
            <p>{notification.message}</p><small><time dateTime={notification.created_at}>{new Intl.DateTimeFormat("en-IN", {
              dateStyle: "medium", timeStyle: "short", timeZone: actor.timezone,
            }).format(new Date(notification.created_at))}</time>{!notification.read_at && " · Unread"}</small></div>
          {!notification.read_at && <MarkRead id={notification.id} version={notification.version} />}
        </li>;
      })}</ul> : <div className="empty-state"><Bell size={24} aria-hidden="true" /><h2>{filter === "all" ? "You’re all caught up" : filter === "unread" ? "No unread notifications" : `No ${filters[filter].toLowerCase()}`}</h2>
        <p>Updates for your workspace actions will appear here.</p>{(filter !== "all" || cursor) && <Link className="button secondary" href="/inbox">Show all notifications</Link>}</div>}
      {(cursor || data.next) && <div className="pagination-bar">
        {cursor && <Link className="button secondary" href={inboxHref(filter)}>First page</Link>}
        {data.next && <Link className="button secondary" href={inboxHref(filter, data.next)}>Next page</Link>}
      </div>}
    </section>
  </div>;
}
