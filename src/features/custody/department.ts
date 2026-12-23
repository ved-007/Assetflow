import { sql } from "drizzle-orm";

// x is the assignment. A member can move teams without returning equipment.
export const liveDepartment = sql`(SELECT h.department_id FROM assignment_department_history h
  WHERE h.assignment_id = x.id AND h.workspace_id = x.workspace_id AND h.ends_at IS NULL)`;
