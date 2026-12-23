import { describe, expect, it } from "vitest";
import { activityHref, activitySummary, safeDetails } from "../../src/features/inbox/activity-format";

describe("activity formatting", () => {
  it("shows meaningful department moves without unchanged role/active noise", () => {
    const changes = {
      before: { department: "Engineering", role: "employee", active: true },
      after: { department: "Facilities", role: "employee", active: true },
    };
    const summary = activitySummary(
      { actor_label: "Samira Sen", action: "member.updated", entity_label: "Raj Mehta" },
      changes,
    );
    expect(summary).toBe("Samira Sen moved Raj Mehta from Engineering to Facilities.");
    expect(safeDetails("member.updated", changes)).toEqual([
      { key: "Department", value: "Engineering → Facilities" },
    ]);
  });

  it("resolves UUIDs in department head appointments and never leaks raw internal IDs", () => {
    const prevId = "11111111-1111-4111-8111-111111111111";
    const names = new Map([[prevId, "Mira Das"]]);
    const summary = activitySummary(
      { actor_label: "Samira Sen", action: "department.head_appointed", entity_label: "Engineering" },
      { before: prevId, after: "Raj Mehta" },
      names,
    );
    expect(summary).toBe("Samira Sen appointed Raj Mehta as head of Engineering, replacing Mira Das.");
    expect(safeDetails("department.head_appointed", { before: prevId, after: "Raj Mehta" }, names)).toEqual([
      { key: "Department head", value: "Mira Das → Raj Mehta" },
    ]);
    expect(safeDetails("department.head_appointed", { before: prevId, after: "Raj Mehta" })).toEqual([
      { key: "Department head", value: "Previous head → Raj Mehta" },
    ]);
  });

  it("deduplicates asset update diffs and strips internal UUID fields", () => {
    const changes = {
      name: "Field laptop",
      categoryId: "22222222-2222-4222-8222-222222222222",
      departmentId: "33333333-3333-4333-8333-333333333333",
      serviceDueOn: "2026-06-10",
      retireOn: null,
      before: { name: "Field laptop", serviceDueOn: null, retireOn: null },
      after: { name: "Field laptop", serviceDueOn: "2026-06-10", retireOn: null },
    };
    const details = safeDetails("asset.updated", changes);
    expect(details).toEqual([{ key: "Service due date", value: "— → 2026-06-10" }]);
    expect(activitySummary({ actor_label: "Anika Rao", action: "asset.updated", entity_label: "AF-0114 · Field laptop" }, changes))
      .toBe("Anika Rao updated AF-0114 · Field laptop (service due date).");
  });

  it("formats retirement lifecycle and retire date changes", () => {
    const details = safeDetails("asset.retire", {
      before: null,
      after: "retired",
      reason: "End of life",
      beforeRetireOn: null,
      retireOn: "2026-12-22",
    });
    expect(details).toEqual([
      { key: "Lifecycle", value: "In service → Retired" },
      { key: "Retire date", value: "— → 2026-12-22" },
      { key: "Reason", value: "End of life" },
    ]);
  });

  it("returns no summary when changes are masked and enforces role-permitted links", () => {
    expect(activitySummary({ actor_label: "Samira Sen", action: "member.updated", entity_label: "Raj Mehta" }, {})).toBeNull();
    const id = "44444444-4444-4444-8444-444444444444";
    expect(activityHref("employee", "asset", id)).toBe(`/assets/${id}`);
    expect(activityHref("employee", "department", id)).toBeNull();
    expect(activityHref("admin", "department", id)).toBe("/organization?tab=departments");
    expect(activityHref("employee", "audit", id)).toBeNull();
    expect(activityHref("manager", "audit", id)).toBe(`/audits/${id}`);
  });
});
