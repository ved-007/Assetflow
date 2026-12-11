import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg, { type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { migrate } from "../../db/migrate";
import { withWorkspace } from "../../src/server/db/scope";
import { readReport } from "../../src/features/reports/queries";
import { fixedClock } from "../../src/server/clock";
import type { Actor } from "../../src/server/auth/actor";

vi.mock("server-only", () => ({}));

const workspaceA = randomUUID();
const workspaceB = randomUUID();
const assetA = randomUUID();
const roomA = randomUUID();
const assetB = randomUUID();
const memberA = randomUUID();
const memberB = randomUUID();

function connection(key: string, database?: string) {
  const value = process.env[key];
  if (!value) throw new Error(`${key} must point to the local integration PostgreSQL cluster`);
  const url = new URL(value);
  if (database) url.pathname = `/${database}`;
  return url.toString();
}

const testDatabase = `assetflow_test_${randomUUID().replaceAll("-", "")}`;
let owner: pg.Client | undefined;
let pool: pg.Pool | undefined;
let created = false;

beforeAll(async () => {
  owner = new pg.Client({ connectionString: connection("MIGRATION_DATABASE_URL"), connectionTimeoutMillis: 4_000 });
  await owner.connect();
  await owner.query(`CREATE DATABASE "${testDatabase}"`);
  created = true;
  const migrationUrl = connection("MIGRATION_DATABASE_URL", testDatabase);
  await migrate(migrationUrl);
  await migrate(migrationUrl);
  pool = new pg.Pool({
    connectionString: connection("DATABASE_URL", testDatabase),
    max: 3,
    connectionTimeoutMillis: 4_000,
    statement_timeout: 5_000,
  });
  const db = drizzle(pool);
  for (const [workspace, member, assets] of [
    [workspaceA, memberA, [assetA, roomA]],
    [workspaceB, memberB, [assetB]],
  ] as const) {
    await withWorkspace(db, workspace, async (tx) => {
      await tx.execute(sql`INSERT INTO workspaces (id, name, kind, expires_at)
        VALUES (${workspace}, 'Test', 'demo', '2099-01-01T00:00:00Z')`);
      await tx.execute(sql`INSERT INTO memberships (id, workspace_id, user_id, display_name, role)
        VALUES (${member}, ${workspace}, NULL, 'Test Member', 'employee')`);
      const category = randomUUID();
      await tx.execute(sql`INSERT INTO categories (id, workspace_id, name) VALUES (${category}, ${workspace}, 'Equipment')`);
      for (const [index, asset] of assets.entries()) {
        await tx.execute(sql`INSERT INTO assets
          (id, workspace_id, tag, name, category_id, location, condition, acquired_on, bookable)
          VALUES (${asset}, ${workspace}, ${`AF-000${index + 1}`}, 'Test asset', ${category}, 'Lab', 'good', '2026-01-01', ${asset === roomA})`);
      }
    });
  }
});

afterAll(async () => {
  await pool?.end();
  if (created) await owner?.query(`DROP DATABASE "${testDatabase}"`);
  await owner?.end();
});

const assignment = (member = memberA, asset = assetA) => ({
  text: `INSERT INTO assignments (workspace_id, asset_id, holder_member_id, snapshot_holder, starts_at, condition)
    VALUES ($1, $2, $3, 'Test Member', '2026-12-05T08:00:00Z', 'good')`,
  values: [workspaceA, asset, member],
});

const booking = (start: string, end: string) => ({
  text: `INSERT INTO bookings (workspace_id, asset_id, organizer_id, starts_at, ends_at)
    VALUES ($1, $2, $3, $4, $5)`,
  values: [workspaceA, roomA, memberA, `2026-12-06T${start}:00+05:30`, `2026-12-06T${end}:00+05:30`],
});

async function begin(client: PoolClient) {
  await client.query("BEGIN");
  await client.query("SELECT set_config('assetflow.workspace_id', $1, true)", [workspaceA]);
}

async function race(first: pg.QueryConfig, second: pg.QueryConfig, conflict: string) {
  const [a, b, observer] = await Promise.all([pool!.connect(), pool!.connect(), pool!.connect()]);
  try {
    const { rows: [{ pid: aPid }] } = await a.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const { rows: [{ pid: bPid }] } = await b.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    expect(aPid).not.toBe(bPid);
    await Promise.all([begin(a), begin(b)]);
    await a.query(first);
    const blockedInsert = b.query(second).then(
      () => ({ code: "unexpected success" }),
      (error: pg.DatabaseError) => ({ code: error.code }),
    );
    const deadline = Date.now() + 3_000;
    let blocked = false;
    while (!blocked && Date.now() < deadline) {
      const result = await observer.query<{ blocked: boolean }>(
        "SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked", [aPid, bPid],
      );
      blocked = result.rows[0].blocked;
      if (!blocked) await pause(20);
    }
    await a.query("COMMIT");
    expect(blocked).toBe(true);
    expect(await blockedInsert).toEqual({ code: conflict });
  } finally {
    await Promise.allSettled([a.query("ROLLBACK"), b.query("ROLLBACK")]);
    a.release();
    b.release();
    observer.release();
  }
}

describe("real PostgreSQL integrity", () => {
  it("protects identity and internal tables while allowing the application runtime", async () => {
    const operator = new pg.Client({ connectionString: connection("MIGRATION_DATABASE_URL", testDatabase) });
    await operator.connect();
    try {
      await operator.query("BEGIN");
      await operator.query("CREATE ROLE assetflow_rls_test NOLOGIN");
      await operator.query("GRANT USAGE ON SCHEMA public TO assetflow_rls_test");
      await operator.query("GRANT SELECT ON auth_users, auth_sessions, auth_accounts, auth_verifications, assetflow_migrations, demo_admissions, demo_cleanup_schedule TO assetflow_rls_test");
      const email = `security-${randomUUID()}@example.test`;
      await operator.query('INSERT INTO auth_users (name, email) VALUES ($1, $2)', ["Security test", email]);
      await operator.query("SET LOCAL ROLE assetflow_rls_test");
      for (const table of ["auth_users", "auth_sessions", "auth_accounts", "auth_verifications", "assetflow_migrations", "demo_admissions", "demo_cleanup_schedule"]) {
        const result = await operator.query(`SELECT count(*)::int AS count FROM "${table}"`);
        expect(result.rows[0].count).toBe(0);
      }
      await operator.query("RESET ROLE");
      const runtime = await pool!.query("SELECT email FROM auth_users WHERE email = $1", [email]);
      // The operator insert is uncommitted, so the runtime connection cannot see it.
      expect(runtime.rows).toEqual([]);
      await operator.query("SET LOCAL ROLE assetflow_runtime");
      const authorized = await operator.query("SELECT email FROM auth_users WHERE email = $1", [email]);
      expect(authorized.rows).toEqual([{ email }]);
    } finally {
      await operator.query("ROLLBACK");
      await operator.end();
    }
  });

  it("migrates a blank database and applies migrations once", async () => {
    const client = new pg.Client({ connectionString: connection("MIGRATION_DATABASE_URL", testDatabase) });
    await client.connect();
    try {
      const result = await client.query("SELECT count(*)::int AS count FROM assetflow_migrations WHERE name = '0001_integrity.sql'");
      expect(result.rows).toEqual([{ count: 1 }]);
      const extension = await client.query("SELECT extname FROM pg_extension WHERE extname = 'btree_gist'");
      expect(extension.rows).toEqual([{ extname: "btree_gist" }]);
    } finally {
      await client.end();
    }
  });

  it("denies unscoped and foreign rows on a reused runtime connection, including after rollback", async () => {
    const singleConnection = new pg.Pool({ connectionString: connection("DATABASE_URL", testDatabase), max: 1 });
    const db = drizzle(singleConnection);
    try {
      const query = sql`SELECT id, pg_backend_pid() AS pid FROM assets ORDER BY tag`;
      const a = await withWorkspace(db, workspaceA, (tx) => tx.execute(query));
      expect(a.rows.map(({ id }) => id)).toEqual([assetA, roomA]);
      expect((await db.execute(query)).rows).toEqual([]);
      const b = await withWorkspace(db, workspaceB, (tx) => tx.execute(query));
      expect(b.rows).toEqual([{ id: assetB, pid: a.rows[0].pid }]);
      await expect(withWorkspace(db, workspaceA, async () => { throw new Error("rollback probe"); }))
        .rejects.toThrow("rollback probe");
      expect((await db.execute(query)).rows).toEqual([]);
      const privileges = await db.execute(sql`
        SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user
      `);
      expect(privileges.rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
    } finally {
      await singleConnection.end();
    }
  });

  it("rejects both a foreign write and composite references crossing workspaces", async () => {
    const db = drizzle(pool!);
    await expect(withWorkspace(db, workspaceB, (tx) =>
      tx.execute(sql`INSERT INTO categories (workspace_id, name) VALUES (${workspaceA}, 'Forbidden')`),
    )).rejects.toMatchObject({ cause: { code: "42501" } });
    for (const input of [assignment(memberB), assignment(memberA, assetB)]) {
      const client = await pool!.connect();
      try {
        await begin(client);
        await expect(client.query(input)).rejects.toMatchObject({ code: "23503" });
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    }
  });

  it("allows exactly one concurrent open assignment", async () => {
    await race(assignment(), assignment(), "23505");
    const rows = await withWorkspace(drizzle(pool!), workspaceA, (tx) =>
      tx.execute(sql`SELECT holder_member_id FROM assignments WHERE asset_id = ${assetA} AND ended_at IS NULL`),
    );
    expect(rows.rows).toEqual([{ holder_member_id: memberA }]);
  });

  it("allows exactly one overlapping booking and accepts a back-to-back slot", async () => {
    await race(booking("09:00", "10:00"), booking("09:30", "10:30"), "23P01");
    const client = await pool!.connect();
    try {
      await begin(client);
      await client.query(booking("10:00", "11:00"));
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    const rows = await withWorkspace(drizzle(pool!), workspaceA, (tx) =>
      tx.execute(sql`SELECT count(*)::int AS count FROM bookings WHERE asset_id = ${roomA}`),
    );
    expect(rows.rows).toEqual([{ count: 2 }]);
  });
});

describe("reports reconcile with PostgreSQL facts", () => {
  it("subtracts repair time from custody, reports 75%, and enforces department scope", async () => {
    const db = drizzle(pool!);
    const department = randomUUID();
    const otherDepartment = randomUUID();
    const press = randomUUID();
    const holder = randomUUID();
    await withWorkspace(db,workspaceA,async (tx) => {
      await tx.execute(sql`INSERT INTO departments (id,workspace_id,name,created_at,updated_at) VALUES
        (${department},${workspaceA},'Lab floor','2026-12-01','2026-12-01'),(${otherDepartment},${workspaceA},'Warehouse','2026-12-01','2026-12-01')`);
      await tx.execute(sql`INSERT INTO memberships (id,workspace_id,display_name,role,department_id)
        VALUES (${holder},${workspaceA},'Fixture holder','employee',${department})`);
      await tx.execute(sql`INSERT INTO assets (id,workspace_id,tag,name,category_id,home_department_id,location,condition,acquired_on,bookable)
        SELECT ${press},${workspaceA},'AF-0310','Fixture press',category_id,${department},'Lab','good','2026-12-10',false FROM assets WHERE id = ${assetA}`);
      await tx.execute(sql`INSERT INTO assignments (workspace_id,asset_id,holder_member_id,snapshot_department_id,snapshot_holder,snapshot_department,starts_at,condition)
        VALUES (${workspaceA},${press},${holder},${department},'Fixture holder','Lab floor','2026-12-10T02:00:00Z','good')`);
      await tx.execute(sql`INSERT INTO repairs (workspace_id,asset_id,reporter_id,reporter_label,description,priority,state,technician_id,opened_at,approved_at,resolved_at)
        VALUES (${workspaceA},${press},${holder},'Fixture holder','Fixture repair','normal','resolved',${memberA},'2026-12-10T04:00:00Z','2026-12-10T04:00:00Z','2026-12-10T06:00:00Z')`);
      await tx.execute(sql`UPDATE departments SET name = 'Renamed lab',updated_at = '2026-12-10T12:00:00Z' WHERE id = ${department}`);
      await tx.execute(sql`UPDATE memberships SET department_id = ${otherDepartment},updated_at = '2026-12-10T13:00:00Z' WHERE id = ${holder}`);
    });
    const actor: Actor = { id: memberA,workspaceId: workspaceA,workspaceName: "Test",role: "head",name:"Fixture head",
      departmentId: department,department:"Lab floor",timezone:"UTC",currency:"USD" };
    const clock = fixedClock(new Date("2026-12-10T10:00:00Z"));
    const filters = { from:"2026-12-10",to:"2026-12-10",resource:press };
    const result = await readReport(actor,"utilization",filters,clock,db);
    expect(result.rows).toEqual([["AF-0310","Fixture press","Equipment","Custody proxy",6,8,75]]);
    expect((await readReport(actor,"allocation",filters,clock,db)).rows).toEqual([["Lab floor",1]]);
    const later = fixedClock(new Date("2026-12-10T14:00:00Z"));
    expect((await readReport({...actor,role:"admin"},"allocation",filters,later,db)).rows).toEqual([["Warehouse",1]]);
    await expect(readReport(actor,"utilization",{...filters,department:otherDepartment},clock,db)).rejects.toMatchObject({status:403});
    expect((await readReport(actor,"utilization",{...filters,resource:assetB},clock,db)).rows).toEqual([]);
  });
});

it("limits scheduled work to the real workspace and retires visitor routines", async () => {
  const { rows } = await pool!.query("SELECT * FROM scheduled_workspaces(now())");
  expect(rows).toHaveLength(1);
  expect([workspaceA, workspaceB]).not.toContain(rows[0].id);
  await expect(pool!.query("SELECT purge_expired_demos(now())")).rejects.toMatchObject({ code: "42501" });
  await expect(pool!.query("SELECT id FROM demo_sessions")).rejects.toMatchObject({ code: "42501" });
});
