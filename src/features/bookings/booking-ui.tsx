"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, ChevronRight, X } from "lucide-react";
import { AssetLabel } from "@/components/patterns/asset-label";
import { Modal } from "@/components/ui/dialog";
import { useCommand } from "@/hooks/use-command";
import { useHydrated } from "@/hooks/use-hydrated";
import type { Resource, Slot } from "./queries";
import { localInstants, localTime, type Busy } from "./time";

type Props = {
  resource: Resource; timezone: string; day: string; available: Busy | null; department?: string | null; existing?: Slot;
  onDone?: () => void;
};

function fieldTime(instant: string | undefined, day: string, time: string, zone: string) {
  return instant ? localTime(instant, zone) : { date: day, time, offset: "" };
}

function TemporalFields({ label, value, change, timezone }: {
  label: string; value: { date: string; time: string; offset: string };
  change: (next: { date: string; time: string; offset: string }) => void; timezone: string;
}) {
  const choices = value.date && value.time ? localInstants(value.date, value.time, timezone) : [];
  return <fieldset className="booking-time-fields">
    <legend>{label}</legend>
    <div className="form-grid">
      <label>{label} date<input type="date" value={value.date} onChange={(event) => change({ ...value, date: event.target.value, offset: "" })} required /></label>
      <label>{label} time<input type="time" value={value.time} onChange={(event) => change({ ...value, time: event.target.value, offset: "" })} required /></label>
    </div>
    {choices.length > 1 && <label>{label} UTC offset<select value={value.offset} onChange={(event) => change({ ...value, offset: event.target.value })} required>
      <option value="">Choose the intended offset</option>
      {choices.map(({ offset }) => <option value={offset} key={offset}>UTC{offset}</option>)}
    </select></label>}
  </fieldset>;
}

export function BookingForm({ resource, timezone, day, available, department, existing, onDone }: Props) {
  const hydrated = useHydrated();
  const [start, setStart] = useState(() => fieldTime(existing?.startsAt ?? available?.start, day, "09:00", timezone));
  const [end, setEnd] = useState(() => fieldTime(existing?.endsAt ?? available?.end, day, "10:00", timezone));
  const [notice, setNotice] = useState("");
  const command = useCommand();
  const router = useRouter();

  function apply(slot: Busy) {
    setStart(localTime(slot.start, timezone));
    setEnd(localTime(slot.end, timezone));
    command.setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const choices = (entry: typeof start) => {
      const slots = localInstants(entry.date, entry.time, timezone);
      return slots.length === 1 ? slots[0].instant : slots.find((slot) => slot.offset === entry.offset)?.instant;
    };
    const startsAt = choices(start);
    const endsAt = choices(end);
    if (!startsAt || !endsAt) { command.setError("Choose a valid local time and select an offset where the hour repeats."); return; }
    if (Date.parse(startsAt) >= Date.parse(endsAt)) { command.setError("The booking must end after it starts."); return; }
    const values = new FormData(event.currentTarget);
    const result = await command.submit(existing ? `/api/v1/bookings/${existing.id}` : "/api/v1/bookings",
      existing ? "PATCH" : "POST", existing ? { startsAt, endsAt, expectedVersion: existing.version }
        : { assetId: resource.id, startsAt, endsAt, departmentId: values.get("department") === "on" ? department : null });
    if (!result) return;
    setNotice(existing ? "Booking rescheduled." : `${resource.name} is booked.`);
    onDone?.();
    router.refresh();
  }

  const alternate = typeof command.details?.start === "string" && typeof command.details?.end === "string"
    ? { start: command.details.start, end: command.details.end } : null;
  return <form className="form-stack booking-form" onSubmit={save}>
    <fieldset aria-label="Booking period" disabled={!hydrated} className={alternate && command.error ? "booking-attempt" : "booking-period"}>
      <TemporalFields label="Start" value={start} change={setStart} timezone={timezone} />
      <TemporalFields label="End" value={end} change={setEnd} timezone={timezone} />
    </fieldset>
    {department && !existing && <label className="check-label"><input name="department" type="checkbox" /> Book for my department</label>}
    {command.error && <div className="notice danger" role="alert"><p>{command.error}</p>
      {alternate && <p>Next free <strong>{localTime(alternate.start, timezone).time}–{localTime(alternate.end, timezone).time}</strong> on {localTime(alternate.start, timezone).date}.</p>}
    </div>}
    {alternate && command.error ? <button type="button" className="button secondary" onClick={() => apply(alternate)}>Use next free slot</button>
      : available && !existing && <button type="button" className="button secondary" onClick={() => apply(available)}>Use next free slot</button>}
    <p role="status" className={notice ? "notice" : "sr-only"}>{notice}</p>
    <button type="submit" className="button primary" disabled={!hydrated || command.isPending}>
      {command.isPending ? "Saving…" : existing ? "Save new time" : "Book resource"}<ChevronRight size={17} aria-hidden="true" />
    </button>
  </form>;
}

export function ManageBooking({ slot, resource, timezone, day }: { slot: Slot; resource: Resource; timezone: string; day: string }) {
  const [move, setMove] = useState(false);
  const [cancel, setCancel] = useState(false);
  const command = useCommand();
  const router = useRouter();
  return <div className="page-actions booking-actions">
    <Modal label="Reschedule booking" description={`${resource.name} · ${resource.tag}`} open={move} onOpenChange={setMove}
      trigger={<button className="button secondary" type="button"><CalendarClock size={16} /> Reschedule</button>}>
      <BookingForm existing={slot} resource={resource} day={day} available={null} timezone={timezone} onDone={() => setMove(false)} />
    </Modal>
    <Modal label="Cancel booking" description={`Release this interval for ${resource.name}.`} open={cancel} onOpenChange={setCancel}
      trigger={<button className="button secondary" type="button"><X size={16} /> Cancel booking</button>}>
      <form className="form-stack" onSubmit={async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const result = await command.submit(`/api/v1/bookings/${slot.id}/cancel`, "POST", { expectedVersion: slot.version, reason: data.get("reason") });
        if (result) { setCancel(false); router.refresh(); }
      }}>
        <label>Cancellation reason<textarea name="reason" minLength={3} maxLength={1000} required /></label>
        {command.error && <p className="notice danger" role="alert">{command.error}</p>}
        <button className="button primary" type="submit" disabled={command.isPending}>{command.isPending ? "Cancelling…" : "Confirm cancellation"}</button>
      </form>
    </Modal>
  </div>;
}

export function BookingBadge({ slot }: { slot: Slot }) {
  return <div className="label-row"><AssetLabel tag={slot.tag} /><span className={`status-pill ${slot.state === "Ongoing" ? "positive" : ""}`}>{slot.state}</span></div>;
}
