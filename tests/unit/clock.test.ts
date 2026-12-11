import { describe, expect, it } from "vitest";
import { addLocalDays, fixedClock, localDate } from "../../src/server/clock";

describe("workspace clock", () => {
  it("crosses the local date boundary at 18:30 UTC in Kolkata", () => {
    expect(localDate(new Date("2026-12-05T18:29:59Z"), "Asia/Kolkata")).toBe("2026-12-05");
    expect(localDate(new Date("2026-12-05T18:30:00Z"), "Asia/Kolkata")).toBe("2026-12-06");
  });

  it("keeps fixed test time immutable and advances calendar dates across leap days", () => {
    const clock = fixedClock(new Date("2028-02-28T12:00:00Z"));
    clock.now().setUTCFullYear(1999);
    expect(localDate(clock.now(), "Asia/Kolkata")).toBe("2028-02-28");
    expect(addLocalDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addLocalDays("2028-02-29", 1)).toBe("2028-03-01");
  });
});
