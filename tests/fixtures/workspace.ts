import { randomInt, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { addLocalDays, localDate } from "../../src/server/clock";
import { drizzle } from "drizzle-orm/node-postgres";
import { hashPassword } from "better-auth/crypto";
import { expect, type APIRequestContext } from "@playwright/test";
import pg from "pg";
import type { WorkspaceTransaction } from "../../src/server/db/scope";

async function seedWorkspace(tx: WorkspaceTransaction, workspaceId: string, now: Date, password: string) {
  const department = { engineering: randomUUID(), facilities: randomUUID(), operations: randomUUID() };
  const member = { raj: randomUUID(), priya: randomUUID(), head: randomUUID(), manager: randomUUID(), other: randomUUID(), admin: randomUUID() };
  const category = { computing: randomUUID(), rooms: randomUUID(), av: randomUUID() };
  const laptop = randomUUID();
  const room = randomUUID();
  const projector = randomUUID();
  const today = localDate(now, "Asia/Kolkata");
  const yesterday = addLocalDays(today, -1);
  const tomorrow = addLocalDays(today, 1);
  const acquisition = addLocalDays(today, -180);

  const users = [
    [member.raj, "Raj Mehta"], [member.priya, "Priya Shah"], [member.head, "Mira Das"],
    [member.manager, "Anika Rao"], [member.other, "Dev Iyer"], [member.admin, "Samira Sen"],
  ];
  for (const [id, name] of users) {
    await tx.execute(sql`INSERT INTO auth_users (id,name,email,"emailVerified") VALUES (${id},${name},${emailFor(name)},true)`);
    await tx.execute(sql`INSERT INTO auth_accounts ("accountId","providerId","userId",password) VALUES (${id},'credential',${id},${password})`);
  }
  const cycle = randomUUID();
  const item = randomUUID();

  // Batch independent inserts. Keep parent rows visible before child statements and audit triggers run.
  await tx.execute(sql`
    WITH new_categories AS (
      INSERT INTO categories (id, workspace_id, name) VALUES
        (${category.computing}, ${workspaceId}, 'Computing'),
        (${category.rooms}, ${workspaceId}, 'Meeting rooms'),
        (${category.av}, ${workspaceId}, 'Audio & visual')
    )
    INSERT INTO departments (id, workspace_id, name, active) VALUES
      (${department.engineering}, ${workspaceId}, 'Engineering', true),
      (${department.facilities}, ${workspaceId}, 'Facilities', true),
      (${department.operations}, ${workspaceId}, 'Operations', true),
      (gen_random_uuid(), ${workspaceId}, 'Field Services', false)
  `);
  await tx.execute(sql`
    WITH new_members AS (
      INSERT INTO memberships (id, workspace_id, display_name, department_id, role, user_id) VALUES
        (${member.raj}, ${workspaceId}, 'Raj Mehta', ${department.engineering}, 'employee', ${member.raj}),
        (${member.priya}, ${workspaceId}, 'Priya Shah', ${department.engineering}, 'employee', ${member.priya}),
        (${member.head}, ${workspaceId}, 'Mira Das', ${department.engineering}, 'head', ${member.head}),
        (${member.manager}, ${workspaceId}, 'Anika Rao', ${department.operations}, 'manager', ${member.manager}),
        (${member.other}, ${workspaceId}, 'Dev Iyer', ${department.facilities}, 'manager', ${member.other}),
        (${member.admin}, ${workspaceId}, 'Samira Sen', ${department.operations}, 'admin', ${member.admin})
    )
    INSERT INTO assets (id, workspace_id, tag, name, category_id, home_department_id, location, condition, acquired_on, bookable) VALUES
      (${laptop}, ${workspaceId}, 'AF-0114', 'Field laptop', ${category.computing}, ${department.engineering}, 'Floor 2 · Engineering', 'good', ${acquisition}, false),
      (${room}, ${workspaceId}, 'AF-0130', 'Room B2', ${category.rooms}, ${department.facilities}, 'Building B · Floor 2', 'excellent', ${acquisition}, true),
      (${projector}, ${workspaceId}, 'AF-0062', 'Portable projector', ${category.av}, ${department.operations}, 'Studio 1', 'good', ${acquisition}, false)
  `);
  await tx.execute(sql`UPDATE departments SET head_id = ${member.head} WHERE id = ${department.engineering}`);
  await tx.execute(sql`
    WITH new_assignments AS (
      INSERT INTO assignments (workspace_id, asset_id, holder_member_id, snapshot_department_id, snapshot_holder, snapshot_department, starts_at, due_on, condition)
      VALUES
        (${workspaceId}, ${laptop}, ${member.priya}, ${department.engineering}, 'Priya Shah', 'Engineering', ${now}::timestamptz - interval '5 days', ${tomorrow}, 'good'),
        (${workspaceId}, ${projector}, ${member.raj}, ${department.engineering}, 'Raj Mehta', 'Engineering', ${now}::timestamptz - interval '7 days', ${yesterday}, 'good')
    ), next_booking AS (
      INSERT INTO bookings (workspace_id, asset_id, organizer_id, starts_at, ends_at)
      VALUES (${workspaceId}, ${room}, ${member.priya}, ${tomorrow + "T09:00:00+05:30"}, ${tomorrow + "T10:00:00+05:30"})
    ), registration_history AS (
      INSERT INTO events (workspace_id,actor_id,actor_label,action,entity_type,entity_id,entity_label,occurred_at,correlation_id,changes,department_id)
      VALUES
        (${workspaceId},${member.manager},'Anika Rao','asset.registered','asset',${laptop},'AF-0114 · Field laptop',
         ${now}::timestamptz - interval '90 days',gen_random_uuid(),'{"category":"Computing"}',${department.engineering}),
        (${workspaceId},${member.manager},'Anika Rao','asset.registered','asset',${projector},'AF-0062 · Portable projector',
         ${now}::timestamptz - interval '83 days',gen_random_uuid(),'{"category":"Audio & visual"}',${department.operations}),
        (${workspaceId},${member.manager},'Anika Rao','asset.registered','asset',${room},'AF-0130 · Room B2',
         ${now}::timestamptz - interval '68 days',gen_random_uuid(),'{"category":"Meeting rooms"}',${department.facilities}),
        (${workspaceId},${member.manager},'Anika Rao','custody.allocated','asset',${laptop},'AF-0114 · Field laptop',
         ${now}::timestamptz - interval '5 days',gen_random_uuid(),'{"holder":"Priya Shah"}',${department.engineering}),
        (${workspaceId},${member.manager},'Anika Rao','custody.allocated','asset',${projector},'AF-0062 · Portable projector',
         ${now}::timestamptz - interval '7 days',gen_random_uuid(),'{"holder":"Raj Mehta"}',${department.engineering})
    ), new_repair AS (
      INSERT INTO repairs (workspace_id,asset_id,reporter_id,reporter_label,description,priority,opened_at,created_at,updated_at)
      VALUES (${workspaceId},${projector},${member.raj},'Raj Mehta',
        'The image flickers when the HDMI connector is moved.', 'normal',
        ${now}::timestamptz - interval '3 hours',${now}::timestamptz - interval '3 hours',${now}::timestamptz - interval '3 hours')
    ), past_bookings AS (
      INSERT INTO bookings (workspace_id,asset_id,organizer_id,starts_at,ends_at)
      VALUES
        (${workspaceId},${room},${member.priya},${addLocalDays(today,-12) + "T10:30:00+05:30"},${addLocalDays(today,-12) + "T11:45:00+05:30"}),
        (${workspaceId},${room},${member.raj},${addLocalDays(today,-18) + "T14:00:00+05:30"},${addLocalDays(today,-18) + "T15:30:00+05:30"})
    )
    INSERT INTO audit_cycles (id,workspace_id,name,location,scope_label,opens_on,closes_on,state,created_by,opened_at,created_at,updated_at)
    VALUES (${cycle},${workspaceId},'Studio equipment check','Studio 1','Studio 1',${yesterday},${tomorrow},'open',
      ${member.admin},${now}::timestamptz - interval '1 day',${now},${now})
  `);
  await tx.execute(sql`
    WITH new_assignee AS (
      INSERT INTO audit_assignees (workspace_id,cycle_id,member_id,member_label,created_at,updated_at)
      VALUES (${workspaceId},${cycle},${member.raj},'Raj Mehta',${now},${now})
    )
    INSERT INTO audit_items (id,workspace_id,cycle_id,asset_id,expected_tag,expected_name,expected_location,expected_holder,
      expected_version,observed,observed_location,observed_asset_version,notes,verifier_id,verifier_label,verified_at,version,created_at,updated_at)
    VALUES (${item},${workspaceId},${cycle},${projector},'AF-0062','Portable projector','Studio 1','Raj Mehta',
      1,'verified','Studio 2',1,'Found on the presentation cart in Studio 2.',${member.raj},'Raj Mehta',${now},2,${now},${now})
  `);
  await tx.execute(sql`
    INSERT INTO findings (workspace_id,cycle_id,item_id,observation_version,kind,created_at,updated_at)
    VALUES (${workspaceId},${cycle},${item},2,'location',${now},${now})
  `);
  return { laptop, bookingDay: tomorrow };
}

const password = "AssetFlow browser fixture credentials";
const emailFor = (name: string) => name.toLowerCase().replaceAll(" ", ".") + "@example.test";

export async function prepareWorkspace() {
  const connection = new URL(process.env.MIGRATION_DATABASE_URL!);
  if (!/^\/assetflow_browser_[a-f0-9]{32}$/.test(connection.pathname) ||
      !["localhost", "127.0.0.1"].includes(connection.hostname)) {
    throw new Error("Browser fixtures require a disposable local database from pnpm test:e2e.");
  }
  const owner = new pg.Client({ connectionString: connection.href });
  await owner.connect();
  try {
    const hashedPassword = await hashPassword(password);
    const workspaceId = randomUUID();
    return await drizzle(owner).transaction(async (tx) => {
      await tx.execute(sql`TRUNCATE workspaces, auth_users, auth_verifications CASCADE`);
      await tx.execute(sql`INSERT INTO workspaces (id, name, kind, next_tag) VALUES (${workspaceId}, 'AssetFlow', 'real', 131)`);
      return { workspaceId, ...await seedWorkspace(tx, workspaceId, new Date(), hashedPassword) };
    });
  } finally { await owner.end(); }
}

export async function signIn(request: APIRequestContext, name = "Raj Mehta") {
  const response = await request.post("/api/v1/auth/sign-in/email", {
    data: { email: emailFor(name), password },
    headers: { origin: "http://localhost:3100", "x-forwarded-for": `198.18.${randomInt(256)}.${randomInt(256)}` },
  });
  expect(response.status(), await response.text()).toBe(200);
}
