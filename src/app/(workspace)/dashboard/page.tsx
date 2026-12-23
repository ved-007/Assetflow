import Link from "next/link";
import { ArrowRight, CalendarPlus, ChevronRight, ClipboardCheck, ShieldCheck, TriangleAlert, Wrench } from "lucide-react";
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
  const scopeLabel = actor.role === "employee" ? "Personal" : actor.role === "head" ? "Department" : "Organization";
  const metrics = [
    { label: "Available", value: counts.available, href: "/assets?status=Available", scope: "Workspace" },
    { label: "Allocated", value: counts.allocated, href: "/assets?status=Allocated", scope: scopeLabel },
    { label: "Maintenance today", value: counts.maintenance, href: "/maintenance?today=1&view=list", scope: scopeLabel },
    { label: "Active bookings", value: counts.active_bookings, href: "/bookings?active=1", scope: scopeLabel },
    { label: "Pending transfers", value: counts.transfers, href: "/custody?type=transfer", scope: scopeLabel },
    { label: "Upcoming returns", value: counts.upcoming, href: "/custody?due=upcoming", scope: scopeLabel },
  ];
  const singleRepair = data.pendingReviews.repairs.length === 1 ? data.pendingReviews.repairs[0] : null;
  const findingCycles = new Set(data.pendingReviews.findings.map((finding) => finding.cycle_id));
  const singleCycleId = findingCycles.size === 1 ? data.pendingReviews.findings[0]?.cycle_id : null;
  const attention = [
    { label: "Overdue returns", value: counts.overdue, href: "/custody?due=overdue", icon: TriangleAlert },
    { label: "Decisions for you ? Equipment requests", value: counts.decisions, href: "/custody?review=1", icon: ClipboardCheck },
    ...(actor.role === "manager" ? [
      {
        label: "Repairs to review",
        value: counts.pending_repairs,
        href: singleRepair ? `/maintenance?repair=${singleRepair.id}&view=list` : "/maintenance?state=pending&view=list",
        icon: Wrench,
      },
      {
        label: "Audit findings to review",
        value: counts.open_findings,
        href: singleCycleId ? `/audits/${singleCycleId}` : "/audits",
        icon: ShieldCheck,
      },
    ] : []),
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
  const custodyBreakdown = [
    counts.pending_transfers_review > 0 ? { label: "Transfers", count: counts.pending_transfers_review, href: "/custody?type=transfer&review=1" } : null,
    counts.pending_returns_review > 0 ? { label: "Returns", count: counts.pending_returns_review, href: "/custody?type=return&review=1" } : null,
    counts.pending_allocations_review > 0 ? { label: "Allocations", count: counts.pending_allocations_review, href: "/custody?type=allocation&review=1" } : null,
  ].filter((item): item is { label: string; count: number; href: string } => item !== null);
  const admin = data.adminChecks;
  const setupIssues = admin ? [
    admin.active_departments === 0 ? { label: "No active departments", href: "/organization?tab=departments" } : null,
    admin.active_categories === 0 ? { label: "No active asset categories", href: "/organization?tab=categories" } : null,
    admin.departments_missing_head > 0 ? { label: `${admin.departments_missing_head} active ${admin.departments_missing_head === 1 ? "department needs" : "departments need"} a Head`, href: "/organization?tab=departments" } : null,
    admin.unappointed_heads > 0 ? { label: `${admin.unappointed_heads} Head ${admin.unappointed_heads === 1 ? "account is" : "accounts are"} not appointed`, href: "/organization?tab=departments" } : null,
    admin.inactive_departments > 0 ? { label: `${admin.inactive_departments} inactive ${admin.inactive_departments === 1 ? "department" : "departments"}`, href: "/organization?tab=departments" } : null,
    admin.inactive_categories > 0 ? { label: `${admin.inactive_categories} inactive ${admin.inactive_categories === 1 ? "category" : "categories"}`, href: "/organization?tab=categories" } : null,
  ].filter((item): item is { label: string; href: string } => item !== null) : [];

  return <div className="workspace-content dashboard-content">
    <OperationalRefresh />
    <header className="page-heading dashboard-heading">
      <div>
        <h1>Dashboard</h1>
        <p className="page-intro"><time dateTime={localDate(refreshed, actor.timezone)}>{today.format(refreshed)}</time> · {scopeLabel} view</p>
      </div>
      <div className="page-actions">
        {registrationOptions && <AssetEditor options={registrationOptions} currency={actor.currency} suffix="" />}
        <Link className="button secondary" href="/bookings"><CalendarPlus size={16} aria-hidden="true" /> {actor.role === "head" && data.headAppointed ? "Book for my department" : "Book resource"}</Link>
        <Link className="button secondary" href="/maintenance?report=1"><Wrench size={16} aria-hidden="true" /> Report an issue</Link>
      </div>
    </header>
    {actor.role === "head" && !data.headAppointed && <p className="notice">Your account has the Department Head role, but an Admin still needs to appoint you to your department before you can book for it or approve team requests.</p>}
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
        {custodyBreakdown.length > 0 && <div className="dashboard-review-chips" aria-label="Custody decisions by type">
          {custodyBreakdown.map((item) => <Link key={item.href} href={item.href}>{item.label}: {item.count}</Link>)}
        </div>}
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
    {(actor.role === "employee" || actor.role === "head") && <section className="operations-panel dashboard-work" aria-labelledby="holdings-title">
      <header className="section-bar dashboard-activity-heading">
        <h2 id="holdings-title">{actor.role === "head" ? "Team equipment" : "My equipment"}</h2>
        <Link className="dashboard-text-link" href="/assets?status=Allocated">View all <ArrowRight size={16} aria-hidden="true" /></Link>
      </header>
      {data.holdings.length ? <ul className="dashboard-work-list">{data.holdings.map((item) => <li key={item.asset_id} data-overdue={item.overdue}>
        <div className="dashboard-work-main">
          <div className="dashboard-booking-resource">
            <AssetLabel tag={item.tag} />
            <Link className="asset-name-link" href={`/assets/${item.asset_id}?view=custody`}>{item.name}</Link>
            {item.overdue && <span className="priority priority-urgent">Overdue</span>}
          </div>
          <p>{actor.role === "head" ? `${item.holder}${item.department ? ` · ${item.department}` : ""}` : "Asset Manager approves returns"}{item.due_on ? ` · Due ${item.due_on}` : ""}</p>
        </div>
        {item.own ? <Link className="button secondary" href={`/custody?item=${item.asset_id}&action=return`}>Request return</Link>
          : <Link className="button secondary" href={`/custody?item=${item.asset_id}`}>Open</Link>}
      </li>)}</ul> : <div className="empty-state"><p>{actor.role === "head" ? "No equipment currently held by your team." : "You don’t have any equipment assigned."}</p></div>}
    </section>}
    {actor.role === "manager" && (data.pendingReviews.custody.length > 0 || data.pendingReviews.repairs.length > 0 || data.pendingReviews.findings.length > 0) && <section className="operations-panel dashboard-work" aria-labelledby="manager-reviews-title">
      <header className="section-bar dashboard-activity-heading">
        <h2 id="manager-reviews-title">Reviews waiting for you</h2>
      </header>
      <ul className="dashboard-work-list">
        {data.pendingReviews.custody.map((item) => <li key={`c-${item.id}`}>
          <div className="dashboard-work-main">
            <div className="dashboard-booking-resource"><AssetLabel tag={item.tag} /><strong>{item.name}</strong><span className="status-pill capitalize">{item.type}</span></div>
            <p>{item.requester_label}{item.source_label ? ` · From ${item.source_label}` : ""}{item.target_label ? ` → ${item.target_label}` : ""}</p>
          </div>
          <Link className="button secondary" href={`/custody?request=${item.id}`}>Review</Link>
        </li>)}
        {data.pendingReviews.repairs.map((item) => <li key={`r-${item.id}`}>
          <div className="dashboard-work-main">
            <div className="dashboard-booking-resource"><AssetLabel tag={item.tag} /><strong>{item.name}</strong><span className={`priority priority-${item.priority}`}>{item.priority} repair</span></div>
            <p>Reported by {item.reporter_label} · {item.description}</p>
          </div>
          <Link className="button secondary" href={`/maintenance?repair=${item.id}&view=list`}>Review repair</Link>
        </li>)}
        {data.pendingReviews.findings.map((item) => <li key={`f-${item.id}`}>
          <div className="dashboard-work-main">
            <div className="dashboard-booking-resource"><AssetLabel tag={item.expected_tag} /><strong>{item.expected_name}</strong><span className="status-pill capitalize">{item.kind} finding</span></div>
            <p>Audit: {item.cycle_name}</p>
          </div>
          <Link className="button secondary" href={`/audits/${item.cycle_id}`}>Review finding</Link>
        </li>)}
      </ul>
    </section>}
    {actor.role === "head" && data.pendingReviews.custody.length > 0 && <section className="operations-panel dashboard-work" aria-labelledby="head-reviews-title">
      <header className="section-bar dashboard-activity-heading">
        <h2 id="head-reviews-title">Team decisions waiting</h2>
        <Link className="dashboard-text-link" href="/custody?review=1">Open queue <ArrowRight size={16} aria-hidden="true" /></Link>
      </header>
      <ul className="dashboard-work-list">{data.pendingReviews.custody.map((item) => <li key={item.id}>
        <div className="dashboard-work-main">
          <div className="dashboard-booking-resource"><AssetLabel tag={item.tag} /><strong>{item.name}</strong><span className="status-pill capitalize">{item.type}</span></div>
          <p>{item.requester_label}{item.source_label ? ` · From ${item.source_label}` : ""}{item.target_label ? ` → ${item.target_label}` : ""}</p>
        </div>
        <Link className="button secondary" href={`/custody?request=${item.id}`}>Review</Link>
      </li>)}</ul>
    </section>}
    {(actor.role === "employee" || actor.role === "head") && data.myRequests.length > 0 && <section className="operations-panel dashboard-work" aria-labelledby="my-requests-title">
      <header className="section-bar dashboard-activity-heading">
        <h2 id="my-requests-title">Open requests</h2>
        <Link className="dashboard-text-link" href="/custody">Open custody <ArrowRight size={16} aria-hidden="true" /></Link>
      </header>
      <ul className="dashboard-work-list">{data.myRequests.map((item) => <li key={item.id}>
        <div className="dashboard-work-main">
          <div className="dashboard-booking-resource"><AssetLabel tag={item.tag} /><strong>{item.name}</strong><span className="status-pill capitalize">{item.type}</span></div>
          <p>{item.target_label ? `To ${item.target_label}` : "Pending check-in"}{item.expected_return_on ? ` · Return ${item.expected_return_on}` : ""}</p>
        </div>
        <Link className="button secondary" href={`/custody?request=${item.id}`}>View</Link>
      </li>)}</ul>
    </section>}
    {actor.role === "admin" && admin && <div className="dashboard-priorities">
      <section className="operations-panel dashboard-work" aria-labelledby="admin-setup-title">
        <header className="section-bar dashboard-activity-heading">
          <h2 id="admin-setup-title">Setup and blockers</h2>
          <Link className="dashboard-text-link" href="/organization">Organization <ArrowRight size={16} aria-hidden="true" /></Link>
        </header>
        {setupIssues.length ? <ul className="dashboard-work-list">{setupIssues.map((issue) => <li key={issue.label}>
          <div className="dashboard-work-main"><p>{issue.label}</p></div>
          <Link className="button secondary" href={issue.href}>Open</Link>
        </li>)}</ul> : <div className="empty-state"><p>Departments, categories, and Head appointments are active.</p></div>}
      </section>
      <section className="operations-panel dashboard-work" aria-labelledby="admin-audits-title">
        <header className="section-bar dashboard-activity-heading">
          <h2 id="admin-audits-title">Audit schedule</h2>
          <Link className="dashboard-text-link" href="/audits">All audits <ArrowRight size={16} aria-hidden="true" /></Link>
        </header>
        {admin.cycles.length ? <ul className="dashboard-work-list">{admin.cycles.map((cycle) => <li key={cycle.id}>
          <div className="dashboard-work-main">
            <div className="dashboard-booking-resource"><strong>{cycle.name}</strong><span className="status-pill capitalize">{cycle.state}</span></div>
            <p>{cycle.opens_on} to {cycle.closes_on}{!cycle.has_independent_manager ? " · Needs independent manager" : ""}</p>
          </div>
          <Link className="button secondary" href={`/audits/${cycle.id}`}>Open</Link>
        </li>)}</ul> : <div className="empty-state"><p>No scheduled or open audits.</p></div>}
      </section>
    </div>}
    <section className="operations-panel dashboard-snapshot" aria-labelledby="snapshot-title">
      <h2 id="snapshot-title">Workspace snapshot</h2>
      <ul className="dashboard-metrics">
        {metrics.map(({ label, value, href, scope }) => <li key={href}>
          <Link href={href}>
            <span>{label}</span>
            <small className="dashboard-metric-scope">{scope}</small>
            <strong>{value.toLocaleString()}</strong>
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
