import { describe, expect, it } from "vitest";
import { dayRange, localInstants, nextFree } from "../../src/features/bookings/time";

describe("booking time", () => {
  it("returns two explicit offsets during a repeated local hour", () => {
    expect(localInstants("2026-11-01","01:30","America/New_York").map((time) => time.offset)).toEqual(["-04:00","-05:00"]);
    expect(localInstants("2026-03-08","02:30","America/New_York")).toEqual([]);
    const short = dayRange("2026-03-08", "America/New_York");
    expect(Date.parse(short.end) - Date.parse(short.start)).toBe(23 * 60 * 60_000);
  });

  it("offers the immediately adjacent interval after a conflict", () => {
    expect(nextFree("2026-12-06T09:30:00+05:30", 60 * 60_000, [
      { start: "2026-12-06T09:00:00+05:30", end: "2026-12-06T10:00:00+05:30" },
      { start: "2026-12-06T11:00:00+05:30", end: "2026-12-06T12:00:00+05:30" },
    ])).toEqual({ start: "2026-12-06T04:30:00.000Z", end: "2026-12-06T05:30:00.000Z" });
  });
});
