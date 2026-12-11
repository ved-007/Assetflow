import "server-only";
import { cache } from "react";
import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Role } from "@/features/organization/roles";
import { database } from "../db/client";
import { withWorkspace } from "../db/scope";
import { HttpError } from "../http";
import { accountSession } from "./session";

export type Actor = {
  id: string;
  workspaceId: string;
  workspaceName: string;
  role: Role;
  name: string;
  departmentId: string | null;
  department: string | null;
  timezone: string;
  currency: string;
};

type ActorRow = {
  id: string; workspace_id: string; workspace_name: string; role: Role; name: string;
  department_id: string | null; department: string | null; timezone: string; currency: string;
};

async function scopedActor(workspaceId: string, identifier: string): Promise<Actor | null> {
  return withWorkspace(database(), workspaceId, async (tx) => {
    const { rows: [actor] } = await tx.execute<ActorRow>(sql`
      SELECT m.id, m.workspace_id, m.role, m.display_name AS name, m.department_id,
        d.name AS department, w.name AS workspace_name, w.timezone, w.currency
      FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
      LEFT JOIN departments d ON d.workspace_id = m.workspace_id AND d.id = m.department_id
      WHERE m.active AND w.kind = 'real' AND m.user_id = ${identifier}
    `);
    if (!actor) return null;
    return {
      id: actor.id, workspaceId: actor.workspace_id, workspaceName: actor.workspace_name,
      name: actor.name, role: actor.role, departmentId: actor.department_id, department: actor.department,
      timezone: actor.timezone, currency: actor.currency,
    };
  });
}

export const currentActor = cache(async (): Promise<Actor | null> => {
  const session = await accountSession(await headers());
  if (session) {
    if (!session.user.emailVerified) return null;
    const { rows: [result] } = await database().execute<{ id: string }>(sql`SELECT real_workspace() AS id`);
    return result?.id ? scopedActor(result.id, session.user.id) : null;
  }
  return null;
});

export async function requirePageActor(destination = "/workspace") {
  const actor = await currentActor();
  if (!actor) redirect(`/login?next=${encodeURIComponent(destination)}`);
  return actor;
}

export async function requireApiActor() {
  const actor = await currentActor();
  if (!actor) throw new HttpError(401, "SESSION_EXPIRED", "Sign in to continue.");
  return actor;
}
