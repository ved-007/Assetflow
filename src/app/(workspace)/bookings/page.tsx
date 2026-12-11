import Link from "next/link";
import { CalendarClock, ChevronLeft, ChevronRight, Clock3, MapPin } from "lucide-react";
import { AssetLabel } from "@/components/patterns/asset-label";
import { OperationalRefresh } from "@/features/workspace/operational-refresh";
import { BookingBadge, BookingForm, ManageBooking } from "@/features/bookings/booking-ui";
import { schedule, type Slot } from "@/features/bookings/queries";
import { calendarFilters } from "@/features/bookings/schema";
import { dayRange, localTime } from "@/features/bookings/time";
import { requirePageActor } from "@/server/auth/actor";
import { addLocalDays } from "@/server/clock";

export const metadata = { title: "Bookings" };

function gridDescription(slot: Slot, timezone: string) {
  return `${localTime(slot.startsAt, timezone).time}–${localTime(slot.endsAt, timezone).time}`;
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePageActor("/bookings");
  const params = Object.fromEntries(Object.entries(await searchParams).filter(([, value]) => value));
  const parsed = calendarFilters.safeParse(params);
  if (!parsed.success) return <section className="guided-panel welcome-panel"><h1>Check the booking filters</h1><Link className="button secondary" href="/bookings">Clear filters</Link></section>;
  const data = await schedule(actor, parsed.data);
  const { resource, date, days, available, slots } = data;
  const timezone = actor.timezone;
  const planUrl = (next?: { date?: string; view?: string }) => `/bookings?${new URLSearchParams({
    ...(resource ? { asset: resource.id } : {}), date: next?.date ?? date, view: next?.view ?? parsed.data.view,
  })}`;
  return <div className="workspace-content">
    <OperationalRefresh />
    <header className="page-heading"><div><h1>Bookings</h1><p className="page-intro">Reserve a shared resource around its existing schedule.</p></div>
      <span className="status-pill"><Clock3 size={14} aria-hidden="true" /> {timezone}</span></header>
    <form className="catalog-filter" action="/bookings">
      <label>Resource<select name="asset" defaultValue={resource?.id ?? ""}>
        <option value="">Choose a resource</option>{data.resources.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.tag}</option>)}
      </select></label>
      <label>Local date<input type="date" name="date" defaultValue={date} required /></label>
      <input type="hidden" name="view" value={parsed.data.view} />
      <button type="submit" className="button secondary">Show schedule</button>
      {parsed.data.active && <Link className="button secondary" href="/bookings">Clear filters</Link>}
    </form>
    {!resource && !parsed.data.active ? <section className="operations-panel"><div className="empty-state"><CalendarClock size={21} /><h2>No shared resources</h2>
      <p>Shared equipment becomes bookable when it is registered in the asset catalog.</p><Link className="button secondary" href="/assets">View assets</Link></div></section> :
      <div className={parsed.data.active ? "" : "operations-grid schedule-grid"}>
        <div>
          {resource && !parsed.data.active && <section className="operations-panel calendar-panel">
            <header className="section-bar">
              <div className="calendar-title"><AssetLabel tag={resource.tag} /><h2>{resource.name}</h2><p><MapPin size={14} aria-hidden="true" /> {resource.location}</p></div>
              <div className="page-actions">
                <Link className="icon-control" href={planUrl({ date: addLocalDays(date, -days) })} aria-label="Previous date"><ChevronLeft size={19} /></Link>
                <Link className="icon-control" href={planUrl({ date: addLocalDays(date, days) })} aria-label="Next date"><ChevronRight size={19} /></Link>
              </div>
            </header>
            <nav className="view-tabs calendar-tabs" aria-label="Calendar view">
              <Link href={planUrl({ view: "day" })} aria-current={days === 1 ? "page" : undefined}>Day</Link>
              <Link href={planUrl({ view: "week" })} aria-current={days === 7 ? "page" : undefined}>Week</Link>
            </nav>
            <div className="calendar-grid" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${days},minmax(64px,1fr))` }}>
              {Array.from({ length: days }, (_, index) => {
                const day = addLocalDays(date, index);
                const range = dayRange(day, timezone);
                const start = Date.parse(range.start);
                const end = Date.parse(range.end);
                return <div className="calendar-day" key={day}><strong>{new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`))}</strong>
                  <div className="calendar-column">
                    {[0, 6, 12, 18].map((hour) => <span key={hour} className="calendar-hour" style={{ top: `${hour / 24 * 100}%` }}>{String(hour).padStart(2, "0")}:00</span>)}
                    {slots.filter((slot) => slot.state !== "Cancelled" && Date.parse(slot.startsAt) < end && Date.parse(slot.endsAt) > start).map((slot) => {
                      const top = (Math.max(start, Date.parse(slot.startsAt)) - start) / (end - start);
                      const position = (Math.min(end, Date.parse(slot.endsAt)) - start) / (end - start);
                      return <div className="calendar-block" style={{ top: `${top * 100}%`, minHeight: `${(position - top) * 100}%` }} key={slot.id}>
                        {gridDescription(slot, timezone)}{days === 1 ? ` · ${slot.label}` : ""}
                      </div>;
                    })}
                  </div>
                </div>;
              })}
            </div>
          </section>}
          <section className="operations-panel booking-agenda">
            <header className="section-bar"><h2>{parsed.data.active ? "Active bookings" : "Slot list"}</h2></header>
            {slots.length ? <ul className="request-list">{slots.map((slot) => <li key={slot.id}>
              <BookingBadge slot={slot} /><h3>{slot.name}</h3>
              <p>{localTime(slot.startsAt, timezone).date} · {gridDescription(slot, timezone)} · {slot.label}</p>
              {slot.manageable && resource && !parsed.data.active && <ManageBooking slot={slot} resource={resource} day={date} timezone={timezone} />}
            </li>)}</ul> : <div className="empty-state"><p>No bookings in this view.</p></div>}
          </section>
        </div>
        {resource && !parsed.data.active && <section className="guided-panel booking-form-panel"><h2>Book {resource.name}</h2>
          {available && <p className="page-intro">Next free {localTime(available.start, timezone).time}–{localTime(available.end, timezone).time} on {localTime(available.start, timezone).date}.</p>}
          <BookingForm key={`${resource.id}-${date}`} resource={resource} day={date} available={available} timezone={timezone}
            department={actor.role === "head" ? actor.departmentId : null} />
        </section>}
      </div>}
    <p className="catalog-footer"><small>Last refreshed <time dateTime={data.refreshedAt}>
      {new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: timezone }).format(new Date(data.refreshedAt))}
    </time></small></p>
  </div>;
}
