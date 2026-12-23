export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const safeFields = new Set([
  "before", "after", "name", "holder", "condition", "location", "category",
  "department", "parent", "head", "startsAt", "endsAt", "dueOn",
  "serviceDueOn", "retireOn", "acquiredOn", "bookable",
  "observation", "status", "role", "active", "reason", "date",
]);

const fieldLabels: Record<string, string> = {
  name: "Name",
  holder: "Holder",
  condition: "Condition",
  location: "Location",
  category: "Category",
  department: "Department",
  parent: "Parent department",
  head: "Department head",
  startsAt: "Starts at",
  endsAt: "Ends at",
  dueOn: "Due date",
  serviceDueOn: "Service due date",
  retireOn: "Retire date",
  acquiredOn: "Acquired date",
  bookable: "Management mode",
  observation: "Observation",
  status: "Status",
  role: "Role",
  active: "Status",
  reason: "Reason",
  date: "Date",
};

const lifecycleLabels: Record<string, string> = {
  lost: "Lost",
  retired: "Retired",
  disposed: "Disposed",
};

const lifecycleActions = new Set(["asset.lose", "asset.recover", "asset.retire", "asset.dispose"]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isScalar = (value: unknown): value is string | number | boolean | null =>
  value === null || ["string", "number", "boolean"].includes(typeof value);

const fieldLabel = (key: string) => fieldLabels[key] ?? key.replace(/([a-z])([A-Z])/g, "$1 $2");

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (key === "active" && typeof value === "boolean") return value ? "Active" : "Inactive";
  if (key === "bookable" && typeof value === "boolean") return value ? "Shared bookings" : "Custody";
  return String(value);
}

function resolveMemberRef(value: unknown, memberNames?: Map<string, string>): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") return null;
  if (uuidPattern.test(value)) return memberNames?.get(value) ?? "Previous head";
  return value;
}

export type ActivityDetail = { key: string; value: string };

export function safeDetails(
  action: string,
  changes: Record<string, unknown>,
  memberNames?: Map<string, string>,
): ActivityDetail[] {
  const details: ActivityDetail[] = [];
  const before = changes.before;
  const after = changes.after;
  const covered = new Set<string>(["before", "after"]);

  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((key) => key !== "before" && key !== "after" && safeFields.has(key));
    for (const key of keys) {
      covered.add(key);
      const from = before[key] === undefined ? null : before[key];
      const to = after[key] === undefined ? null : after[key];
      if (!isScalar(from) || !isScalar(to)) continue;
      if (from === to) continue;
      details.push({ key: fieldLabel(key), value: `${formatValue(key, from)} → ${formatValue(key, to)}` });
    }
  } else if (before === undefined && isPlainObject(after)) {
    for (const [key, value] of Object.entries(after)) {
      if (key === "before" || key === "after" || !safeFields.has(key) || !isScalar(value) || value === null) continue;
      covered.add(key);
      details.push({ key: fieldLabel(key), value: formatValue(key, value) });
    }
  } else if ("before" in changes || "after" in changes) {
    if (action === "department.head_appointed") {
      const from = resolveMemberRef(before, memberNames) ?? "—";
      const to = resolveMemberRef(after, memberNames) ?? "—";
      details.push({ key: "Department head", value: `${from} → ${to}` });
    } else if (lifecycleActions.has(action)) {
      const from = typeof before === "string" ? (lifecycleLabels[before] ?? before) : "In service";
      const to = typeof after === "string" ? (lifecycleLabels[after] ?? after) : "In service";
      details.push({ key: "Lifecycle", value: `${from} → ${to}` });
    } else if (isScalar(before) && isScalar(after) && before !== after) {
      details.push({ key: "Change", value: `${formatValue("before", before)} → ${formatValue("after", after)}` });
    }
  }

  if (action === "asset.retire" && "retireOn" in changes) {
    covered.add("retireOn");
    const from = isScalar(changes.beforeRetireOn) ? formatValue("retireOn", changes.beforeRetireOn) : "—";
    const to = isScalar(changes.retireOn) ? formatValue("retireOn", changes.retireOn) : "—";
    details.push({ key: "Retire date", value: `${from} → ${to}` });
  }

  for (const [key, value] of Object.entries(changes)) {
    if (covered.has(key) || !safeFields.has(key) || value === undefined || !isScalar(value)) continue;
    if (value === null && action !== "asset.registered") continue;
    details.push({ key: fieldLabel(key), value: formatValue(key, value) });
  }
  return details;
}

export function activitySummary(
  entry: { actor_label: string; action: string; entity_label: string },
  changes: Record<string, unknown>,
  memberNames?: Map<string, string>,
): string | null {
  if (!Object.keys(changes).length) return null;
  const actor = entry.actor_label;
  const entity = entry.entity_label;
  const before = isPlainObject(changes.before) ? changes.before : undefined;
  const after = isPlainObject(changes.after) ? changes.after : undefined;

  if ((entry.action === "member.updated" || entry.action === "member.role_changed") && before && after) {
    const clauses: string[] = [];
    if (before.department !== after.department) {
      const fromDept = formatValue("department", before.department);
      const toDept = formatValue("department", after.department);
      clauses.push(`moved ${entity} from ${fromDept} to ${toDept}`);
    }
    if (before.role !== after.role) {
      clauses.push(`changed ${entity}’s role from ${formatValue("role", before.role)} to ${formatValue("role", after.role)}`);
    }
    if (before.active !== after.active && typeof after.active === "boolean") {
      clauses.push(`${after.active ? "reactivated" : "deactivated"} ${entity}`);
    }
    if (clauses.length) return `${actor} ${clauses.join(" and ")}.`;
  }

  if (entry.action === "department.head_appointed") {
    const next = resolveMemberRef(changes.after, memberNames);
    const prev = resolveMemberRef(changes.before, memberNames);
    if (next) {
      return prev
        ? `${actor} appointed ${next} as head of ${entity}, replacing ${prev}.`
        : `${actor} appointed ${next} as head of ${entity}.`;
    }
  }

  if (entry.action === "department.created") return `${actor} created department ${entity}.`;
  if (entry.action === "department.updated" && before && after) {
    const clauses: string[] = [];
    if (before.name !== after.name) clauses.push(`renamed ${formatValue("name", before.name)} to ${formatValue("name", after.name)}`);
    if (before.head !== after.head) clauses.push(`changed head from ${formatValue("head", before.head)} to ${formatValue("head", after.head)}`);
    if (before.parent !== after.parent) clauses.push(`changed parent from ${formatValue("parent", before.parent)} to ${formatValue("parent", after.parent)}`);
    if (before.active !== after.active && typeof after.active === "boolean") clauses.push(after.active ? "activated it" : "deactivated it");
    if (clauses.length) return `${actor} updated ${entity}: ${clauses.join(", ")}.`;
  }

  if (entry.action === "asset.registered") return `${actor} registered ${entity}.`;
  if (entry.action === "asset.retire") return `${actor} retired ${entity}.`;
  if (entry.action === "asset.lose") return `${actor} marked ${entity} as lost.`;
  if (entry.action === "asset.recover") return `${actor} recovered ${entity}.`;
  if (entry.action === "asset.dispose") return `${actor} disposed of ${entity}.`;
  if (entry.action === "asset.updated" && before && after) {
    const changed = safeDetails(entry.action, changes, memberNames).map((item) => item.key.toLowerCase());
    if (changed.length) return `${actor} updated ${entity} (${changed.join(", ")}).`;
  }
  return null;
}

export function activityHref(
  role: "admin" | "manager" | "head" | "employee",
  entityType: string,
  entityId: string,
): string | null {
  if (!uuidPattern.test(entityId)) return null;
  if (entityType === "asset") return `/assets/${entityId}`;
  if (entityType === "audit") return role === "admin" || role === "manager" ? `/audits/${entityId}` : null;
  if (entityType === "department") return role === "admin" ? "/organization?tab=departments" : null;
  if (entityType === "category") return role === "admin" ? "/organization?tab=categories" : null;
  if (entityType === "member") return role === "admin" ? "/organization?tab=members" : null;
  if (entityType === "booking") return "/bookings";
  if (entityType === "repair" || entityType === "maintenance") return "/maintenance";
  if (entityType === "custody" || entityType === "request") return "/custody";
  return null;
}
