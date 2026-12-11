import { describe,expect,it } from "vitest";
import { bookedMinutes,measure } from "../../src/features/reports/model";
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
  it("quotes cells and neutralizes formula prefixes", () => {
    expect(csvCell(' =HYPERLINK("x")')).toBe('"\' =HYPERLINK(""x"")"');
    expect(csvCell(-3)).toBe('"-3"');
  });
});
