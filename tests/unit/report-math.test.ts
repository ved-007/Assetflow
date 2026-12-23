import { describe,expect,it } from "vitest";
import { bookedMinutes,measure,reportMetrics,trendRows,utilizationBuckets,utilizationTrend } from "../../src/features/reports/model";
import { csvCell } from "../../src/server/csv";

describe("report math", () => {
  it("merges overlap and shows unavailable utilization when service time is zero", () => {
    expect(measure({start:0,end:100},[{start:20,end:40}],[{start:0,end:60},{start:50,end:70}]))
      .toMatchObject({ eligibleMs:80,occupiedMs:50,percentage:62.5 });
    expect(measure({start:0,end:100},[{start:0,end:100}],[{start:0,end:100}]).percentage).toBeNull();
  });
  it("clips at the reporting boundary and counts both occurrences of a repeated local hour", () => {
    const parse = Date.parse;
    const start = parse("2026-11-01T05:30:00Z");
    const end = parse("2026-11-01T07:15:00Z");
    const buckets = bookedMinutes([{start:start-3_600_000,end}],{start,end},"America/New_York");
    expect(buckets[6*24+1]).toBe(90);
    expect(buckets[6*24+2]).toBe(15);
    expect(buckets.reduce((sum,minutes)=>sum+minutes,0)).toBe(105);
  });
  it("builds daily and weekly utilization trend buckets and preserves N/A for zero eligible time", () => {
    const daily = utilizationBuckets("2026-11-01","2026-11-02","Asia/Kolkata");
    expect(daily).toHaveLength(2);
    expect(daily.every((bucket) => bucket.granularity === "day")).toBe(true);
    const weekly = utilizationBuckets("2026-10-01","2026-11-10","Asia/Kolkata");
    expect(weekly[0].granularity).toBe("week");
    expect(weekly[0].start).toBe("2026-10-01");
    expect(weekly.at(-1)?.end).toBe("2026-11-10");

    const day1 = daily[0];
    const day2 = daily[1];
    const trend = utilizationTrend(daily, [
      { acquiredAt: day1.startMs, removed: [{ start: day2.startMs, end: day2.endMs }], occupancy: [{ start: day1.startMs, end: day1.startMs + 6 * 3_600_000 }], bookable: true },
      { acquiredAt: day2.startMs, removed: [{ start: day2.startMs, end: day2.endMs }], occupancy: [], bookable: false },
    ]);
    expect(trend[0]).toMatchObject({ sharedOccupiedHours: 6, sharedEligibleHours: 24, sharedPct: 25, custodyPct: null, totalPct: 25 });
    expect(trend[1]).toMatchObject({ sharedPct: null, custodyEligibleHours: 0, custodyPct: null, totalPct: null });
    const exported = trendRows(trend, true);
    expect(exported[0][9]).toBe("N/A");
    expect(exported[1][6]).toBe("N/A");
    expect(exported[1][12]).toBe("N/A");
  });
  it("labels deadline counts as schedules rather than assets", () => {
    expect(reportMetrics.deadlines.unit).toBe("schedules");
  });
  it("quotes cells and neutralizes formula prefixes", () => {
    expect(csvCell(' =HYPERLINK("x")')).toBe('"\' =HYPERLINK(""x"")"');
    expect(csvCell(-3)).toBe('"-3"');
  });
});
