export const roleLabels = {
  employee: "Employee",
  head: "Department Head",
  manager: "Asset Manager",
  admin: "Admin",
} as const;

export type Role = keyof typeof roleLabels;
