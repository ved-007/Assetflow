import Link from "next/link";
import { ArrowRight, CalendarPlus, ChevronRight, ClipboardCheck, TriangleAlert, Wrench } from "lucide-react";
import { AssetLabel } from "@/components/patterns/asset-label";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";
import { AssetEditor } from "@/features/assets/asset-editor";
import { operationalDashboard } from "@/features/custody/dashboard";
import { catalogOptions } from "@/features/organization/queries";
import { requirePageActor } from "@/server/auth/actor";
import { localDate } from "@/server/clock";

export const metadata = { title: "Dashboard" };

export default async function Page() {
  const actor = await requirePageActor("/dashboard");
  const [data, registrationOptions] = await Promise.all([
    operationalDashboard(actor),
    actor.role === "manager" ? catalogOptions(actor) : null,
  ]);
  const counts = data.counts;
  const metrics = [
    { label: "Available", value: counts.available, href: "/assets?status=Available" },
    { label: "Allocated", value: counts.allocated, href: "/assets?status=Allocated" },
    { label: "Maintenance today", value: counts.maintenance, href: "/maintenance?today=1&view=list" },
    { label: "Active bookings", value: counts.active_bookings, href: "/bookings?active=1" },
    { label: "Pending transfers", value: counts.transfers, href: "/custody?type=transfer" },
    { label: "Upcoming returns", value: counts.upcoming, href: "/custody?due=upcoming" },
  ];
  const attention = [
    { label: "Overdue returns", value: counts.overdue, href: "/custody?due=overdue", icon: TriangleAlert },
    { label: "Decisions for you", value: counts.decisions, href: "/custody?review=1", icon: ClipboardCheck },
  ];
  const dateTime = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: actor.timezone,
  });
  const today = new Intl.DateTimeFormat("en-IN", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: actor.timezone,
  });
  const refreshed = new Date(data.refreshedAt);
  const booking = data.nextBooking;
  const bookingPath = booking ? {
    pathname: "/bookings",
    query: { asset: booking.asset_id, date: localDate(new Date(booking.starts_at), actor.timezone) },
  } : null;

  return <div className="workspace-content dashboard-content">
    <OperationalRefresh />
    <header className="page-heading dashboard-heading">
      <div>
        <h1>Dashboard</h1>
        <p className="page-intro"><time dateTime={localDate(refreshed, actor.timezone)}>{today.format(refreshed)}</time></p>
      </div>
      <div className="page-actions">
        {registrationOptions && <AssetEditor options={registrationOptions} currency={actor.currency} suffix="" />}
        <Link className="button secondary" href="/bookings"><CalendarPlus size={16} aria-hidden="true" /> Book resource</Link>
        <Link className="button secondary" href="/maintenance?report=1"><Wrench size={16} aria-hidden="true" /> Report an issue</Link>
      </div>
    </header>
    <div className="dashboard-priorities">
      <section className="operations-panel dashboard-queue" aria-labelledby="attention-title">
        <h2 id="attention-title">Needs attention</h2>
        <ul>
          {attention.map(({ label, value, href, icon: Icon }) => <li key={href}>
            <Link href={href} data-pending={value > 0}>
              <Icon className="dashboard-queue-icon" size={17} aria-hidden="true" />
              <strong>{value.toLocaleString()}</strong>
              <span>{label}</span>
              <ChevronRight className="dashboard-queue-arrow" size={16} aria-hidden="true" />
            </Link>
          </li>)}
        </ul>
      </section>
      <section className="operations-panel dashboard-booking" data-scheduled={Boolean(booking)} aria-labelledby="booking-title">
        <h2 id="booking-title">Next booking</h2>
        {booking && bookingPath ? <>
          <div className="dashboard-booking-resource">
            <AssetLabel tag={booking.tag} />
            <h3>{booking.name}</h3>
          </div>
          <p>{dateTime.formatRange(new Date(booking.starts_at), new Date(booking.ends_at))}</p>
          <Link className="dashboard-text-link" href={bookingPath}>View schedule <ArrowRight size={16} aria-hidden="true" /></Link>
        </> : <p>No upcoming bookings in your scope.</p>}
      </section>
    </div>
    <section className="operations-panel dashboard-snapshot" aria-labelledby="snapshot-title">
      <h2 id="snapshot-title">Workspace snapshot</h2>
      <ul className="dashboard-metrics">
        {metrics.map(({ label, value, href }) => <li key={href}>
          <Link href={href}>
            <span>{label}</span><strong>{value.toLocaleString()}</strong>
            <ChevronRight size={15} aria-hidden="true" />
          </Link>
        </li>)}
      </ul>
    </section>
    <section className="operations-panel" aria-labelledby="dashboard-activity-title">
      <header className="section-bar dashboard-activity-heading">
        <h2 id="dashboard-activity-title">Recent activity</h2>
        <Link className="dashboard-text-link" href="/activity">View activity <ArrowRight size={16} aria-hidden="true" /></Link>
      </header>
      {data.activity.length ? <ol className="dashboard-activity">
        {data.activity.map((event) => {
          const timestamp = new Date(event.occurred_at);
          const asset = /^(AF-\d+) · (.+)$/.exec(event.entity_label);
          return <li key={event.id}>
            <strong>{event.action.split(".").at(-1)?.replaceAll("_", " ")}</strong>
            <span className="dashboard-activity-entity">
              {asset ? <><AssetLabel tag={asset[1]} /> <span>{asset[2]}</span></> : event.entity_label}
            </span>
            <time dateTime={timestamp.toISOString()}>{dateTime.format(timestamp)}</time>
          </li>;
        })}
      </ol> : <div className="empty-state"><p>No recent activity in your scope.</p></div>}
    </section>
    <p className="catalog-footer"><small>Last refreshed <time dateTime={data.refreshedAt}>{dateTime.format(refreshed)}</time></small></p>
  </div>;
}
