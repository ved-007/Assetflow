import Link from "next/link";
import { Bell, CalendarClock, ClipboardCheck, Info, TriangleAlert } from "lucide-react";
import { inbox, inboxFilter } from "@/features/inbox/queries";
import { MarkRead } from "@/features/inbox/read-button";
import { requirePageActor } from "@/server/auth/actor";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";

export const metadata = { title: "Inbox" };
const icons = { info: Info, alert: TriangleAlert, approval: ClipboardCheck, booking: CalendarClock };
const filters = { all: "All", alert: "Alerts", approval: "Approvals", booking: "Bookings" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const actor = await requirePageActor("/inbox");
  const filter = inboxFilter((await searchParams).filter);
  const data = await inbox(actor, filter);
  return <div className="workspace-content">
    <OperationalRefresh />
    <header className="page-heading"><div><h1>Inbox</h1><p className="page-intro">{data.unread} unread {data.unread === 1 ? "notification" : "notifications"}.</p></div></header>
    <nav className="view-tabs" aria-label="Inbox filters">{Object.entries(filters).map(([key, name]) =>
      <Link key={key} href={key === "all" ? "/inbox" : `/inbox?filter=${key}`} aria-current={filter === key ? "page" : undefined}>{name}</Link>)}</nav>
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
      })}</ul> : <div className="empty-state"><Bell size={24} aria-hidden="true" /><h2>{filter === "all" ? "You’re all caught up" : `No ${filters[filter].toLowerCase()}`}</h2>
        <p>Updates for your workspace actions will appear here.</p>{filter !== "all" && <Link className="button secondary" href="/inbox">Show all notifications</Link>}</div>}
    </section>
  </div>;
}
