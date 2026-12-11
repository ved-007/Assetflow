import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { sql } from "drizzle-orm";
import type { Actor } from "../auth/actor";
import { systemClock, type Clock } from "../clock";
import { HttpError } from "../http";
import { database } from "./client";
import { withWorkspace, type WorkspaceTransaction } from "./scope";

export type CommandContext = {
  actor: Actor;
  tx: WorkspaceTransaction;
  now: Date;
  correlationId: string;
};

type Result = Record<string, unknown>;

export function pgCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  return "cause" in error ? pgCode(error.cause) : undefined;
}

export function assertVersion(expected: number, actual: number) {
  if (expected !== actual) throw new HttpError(409, "STALE_VERSION", "This record changed. Refresh it and review the latest details.");
}

export function forbidden(message = "Your role cannot perform this action."): never {
  throw new HttpError(403, "FORBIDDEN", message);
}

export function missing(label = "record"): never {
  throw new HttpError(404, "NOT_FOUND", `That ${label} is unavailable.`);
}

export async function runCommand<T extends Result>(options: {
  actor: Actor;
  command: string;
  key: string;
  input: object;
  roles?: Actor["role"][];
  clock?: Clock;
}, work: (context: CommandContext) => Promise<T>): Promise<T> {
  const { actor, command, key, input, roles, clock = systemClock } = options;
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  for (let attempt = 0; ; attempt++) {
    try {
      return await withWorkspace(database(), actor.workspaceId, async (tx) => {
        const { rows: [current] } = await tx.execute<{ active: boolean; role: Actor["role"]; department_id: string | null; display_name: string }>(sql`
          SELECT active, role, department_id, display_name FROM memberships WHERE id = ${actor.id}
        `);
        if (!current?.active) throw new HttpError(401, "SESSION_EXPIRED", "Your workspace membership is unavailable.");
        if (roles && !roles.includes(current.role)) forbidden();
        const commandActor = { ...actor, role: current.role, departmentId: current.department_id, name: current.display_name };
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${actor.workspaceId + ":" + actor.id + ":" + command + ":" + key}, 0))`);
        const { rows: [receipt] } = await tx.execute<{ payload_hash: string; result: T }>(sql`
          SELECT payload_hash, result FROM command_receipts WHERE actor_id = ${actor.id} AND command = ${command} AND key = ${key}
        `);
        if (receipt) {
          if (receipt.payload_hash !== hash) throw new HttpError(409, "KEY_REUSED", "That submission key was already used with different details.");
          return receipt.result;
        }
        const now = clock.now();
        const result = await work({ actor: commandActor, tx, now, correlationId: randomUUID() });
        await tx.execute(sql`
          INSERT INTO command_receipts (workspace_id, actor_id, command, key, payload_hash, result, created_at)
          VALUES (${actor.workspaceId}, ${actor.id}, ${command}, ${key}, ${hash}, ${JSON.stringify(result)}::jsonb, ${now})
        `);
        return result;
      });
    } catch (error) {
      if (pgCode(error) !== "40P01" || attempt >= 2) throw error;
      await pause(25 * (attempt + 1));
    }
  }
}

export async function recordEvent(context: CommandContext, event: {
  action: string;
  entityType: string;
  entityId: string;
  label: string;
  changes?: Record<string, unknown>;
  departmentId?: string | null;
}) {
  const { tx, actor, now, correlationId } = context;
  const { rows: [row] } = await tx.execute<{ id: string }>(sql`
    INSERT INTO events (workspace_id, actor_id, actor_label, action, entity_type, entity_id, entity_label,
      occurred_at, correlation_id, changes, department_id)
    VALUES (${actor.workspaceId}, ${actor.id}, ${actor.name}, ${event.action}, ${event.entityType}, ${event.entityId},
      ${event.label}, ${now}, ${correlationId}, ${JSON.stringify(event.changes ?? {})}::jsonb, ${event.departmentId ?? null})
    RETURNING id
  `);
  return row.id;
}
