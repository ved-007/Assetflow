import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { config } from "@/server/config";
import { connectionOptions } from "./connection-options";

let pool: Pool | undefined;
let db: ReturnType<typeof drizzle<Record<string, never>>> | undefined;

export function runtimePool() {
  if (pool) return pool;
  pool = new Pool({
    ...connectionOptions(config().DATABASE_URL),
    max: config().DATABASE_POOL_MAX,
    // Allow a cold TLS handshake or a short queue behind the pool.
    connectionTimeoutMillis: 5_000,
    keepAlive: true,
    idleTimeoutMillis: 30_000,
    statement_timeout: 5_000,
  });
  pool.on("error", () => {
    console.error(JSON.stringify({ event: "database_pool_error", error: "IDLE_CONNECTION_FAILED" }));
  });
  return pool;
}

export function database() {
  return db ??= drizzle<Record<string, never>>(runtimePool());
}
