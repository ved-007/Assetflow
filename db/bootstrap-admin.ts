import { config } from "dotenv";
import pg from "pg";
import { z } from "zod";

config({ path: [".env.local", ".env"], quiet: true });
const email = z.email().parse(process.argv[2]).toLowerCase();
const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("MIGRATION_DATABASE_URL is required");

const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query("BEGIN");
  const { rows: [workspace] } = await client.query<{ id: string }>("SELECT id FROM workspaces WHERE kind = 'real' FOR UPDATE");
  if (!workspace) throw new Error("Run database migrations first.");
  const existing = await client.query("SELECT id FROM memberships WHERE workspace_id = $1 AND role = 'admin'", [workspace.id]);
  if (existing.rowCount) throw new Error("An Admin was already bootstrapped. Use the directory for future changes.");
  const { rows: [user] } = await client.query<{ id: string; name: string }>(
    'SELECT id, name FROM auth_users WHERE email = $1 AND "emailVerified" FOR UPDATE', [email],
  );
  if (!user) throw new Error("The selected account must exist and have a verified email.");
  const result = await client.query(`
    INSERT INTO memberships (workspace_id, user_id, display_name, role) VALUES ($1, $2, $3, 'admin')
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = 'admin', version = memberships.version + 1, updated_at = now()
    WHERE memberships.active
  `, [workspace.id, user.id, user.name]);
  if (result.rowCount !== 1) throw new Error("The selected membership is disabled.");
  await client.query("COMMIT");
  console.log("First Admin bootstrapped.");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
