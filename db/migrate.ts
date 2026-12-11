import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import pg from "pg";

export async function migrate(connectionString: string, log: (message: string) => void = () => {}) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock(31022, 1)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS assetflow_migrations (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const folder = new URL("./migrations/", import.meta.url);
    const files = (await readdir(folder)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
    for (const name of files) {
      const body = (await readFile(new URL(name, folder), "utf8")).replaceAll("\r\n", "\n");
      const checksum = createHash("sha256").update(body).digest("hex");
      const { rows: [applied] } = await client.query<{ checksum: string }>(
        "SELECT checksum FROM assetflow_migrations WHERE name = $1", [name],
      );
      if (applied) {
        if (applied.checksum !== checksum) throw new Error(`Applied migration was modified: ${name}`);
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(body);
        await client.query("INSERT INTO assetflow_migrations VALUES ($1, $2)", [name, checksum]);
        await client.query("COMMIT");
        log(`Applied ${name}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase()) {
  config({ path: [".env.local", ".env"], quiet: true });
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required");
  await migrate(url, console.log);
}
