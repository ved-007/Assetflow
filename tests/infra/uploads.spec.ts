import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { expect, test } from "@playwright/test";
import pg from "pg";
import { fixtureFile } from "../fixtures/files";
import { startMailSink } from "../e2e/mail-sink";

const origin = "http://localhost:3100";
const markedPdf = Buffer.from("%PDF-1.7\nassetflow-scan-test-flag");

test("real upload scans before publication and keeps objects private", async ({ browser, request }) => {
  const endpoint = new URL(process.env.STORAGE_ENDPOINT!);
  const bucket = process.env.STORAGE_BUCKET;
  if (!["localhost", "127.0.0.1"].includes(endpoint.hostname) || bucket !== "assetflow-upload-smoke") {
    throw new Error("Use the dedicated loopback assetflow-upload-smoke bucket for this test.");
  }
  const migration = new URL(process.env.MIGRATION_DATABASE_URL!);
  if (!/^\/assetflow_browser_[a-f0-9]{32}$/.test(migration.pathname)) {
    throw new Error("Run this check through pnpm test:e2e to provision a temporary database.");
  }
  const storage = new S3Client({
    endpoint: endpoint.href,
    region: process.env.STORAGE_REGION ?? "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.STORAGE_ACCESS_KEY!, secretAccessKey: process.env.STORAGE_SECRET_KEY! },
  });
  const owner = new pg.Client({ connectionString: migration.href });
  const session = await browser.newContext({ baseURL: origin });
  const mail = await startMailSink();
  let workspace: string | undefined;
  try {
    await owner.connect();
    workspace = (await owner.query("SELECT real_workspace() AS id")).rows[0].id;
    const category = (await owner.query("INSERT INTO categories (workspace_id,name) VALUES ($1,'Verification device') RETURNING id", [workspace])).rows[0].id;
    const asset = (await owner.query(`INSERT INTO assets (workspace_id,tag,name,category_id,location,condition,acquired_on,bookable)
      VALUES ($1,'AF-9000','Verification tablet',$2,'Bench','good',current_date,false) RETURNING id`, [workspace, category])).rows[0].id;
    const email = `upload-${randomUUID()}@example.test`;
    const password = "AssetFlow upload smoke test";
    const auth = (command: string, data: object) => session.request.post(`/api/v1/auth/${command}`, { data, headers: { origin } });
    const enrolled = await auth("sign-up/email", { name: "Upload verifier", email, password });
    expect(enrolled.status(), await enrolled.text()).toBe(200);
    await expect.poll(() => mail.link(email, "Verify your AssetFlow email")).toContain("/verify-email");
    const page = await session.newPage();
    await page.goto(mail.link(email, "Verify your AssetFlow email"));
    const signedIn = await auth("sign-in/email", { email, password });
    expect(signedIn.status(), await signedIn.text()).toBe(200);

    const submit = (buffer: Buffer, mimeType: string, key = randomUUID()) => session.request.post("/api/v1/files", {
      multipart: { assetId: asset, expectedVersion: "1", file: { name: "inspection.pdf", mimeType, buffer } },
      headers: { origin, "idempotency-key": key },
    });
    const keys = async () => (await storage.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${workspace}/` }))).Contents?.map(({ Key }) => Key) ?? [];
    const clean = fixtureFile("inspection")!.bytes;
    expect((await submit(clean, "application/pdf")).status()).toBe(403);
    await owner.query("UPDATE memberships SET role = 'manager' WHERE user_id = (SELECT id FROM auth_users WHERE email = $1)", [email]);
    const invalid = await submit(clean, "image/png");
    expect((await invalid.json()).error.code).toBe("INVALID_FILE");
    const oversized = await submit(Buffer.alloc(5 * 1024 * 1024 + 1), "application/pdf");
    expect((await oversized.json()).error.code).toBe("FILE_SIZE");
    const rejected = await submit(markedPdf, "application/pdf");
    expect(rejected.status(), await rejected.text()).toBe(422);
    expect((await rejected.json()).error.code).toBe("FILE_REJECTED");
    expect(await keys()).toEqual([]);
    expect((await owner.query("SELECT id FROM attachments WHERE workspace_id = $1", [workspace])).rowCount).toBe(0);

    const key = randomUUID();
    const accepted = await submit(clean, "application/pdf", key);
    expect(accepted.status(), await accepted.text()).toBe(201);
    const record = await accepted.json();
    expect(await (await submit(clean, "application/pdf", key)).json()).toEqual(record);
    const objectKeys = await keys();
    expect(objectKeys).toHaveLength(1);
    const anonymousObject = await request.get(new URL(`${bucket}/${objectKeys[0]}`, endpoint).href);
    expect(anonymousObject.status()).toBe(403);
    const link = await session.request.get(`/api/v1/files/${record.id}`, { maxRedirects: 0 });
    expect(link.status()).toBe(307);
    const signed = link.headers().location;
    expect((await request.get(signed)).status()).toBe(401);
    const download = await session.request.get(signed);
    expect(download.status()).toBe(200);
    expect(download.headers()["content-disposition"]).toContain("attachment");
    expect(await download.body()).toEqual(clean);
  } finally {
    try {
      if (workspace) {
        const objects = await storage.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${workspace}/` }));
        for (const { Key } of objects.Contents ?? []) await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
      }
    } finally {
      storage.destroy();
      await Promise.all([mail.close(), session.close(), owner.end()]);
    }
  }
});
