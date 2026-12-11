import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { config } from "dotenv";
import pg from "pg";
import { migrate } from "../db/migrate";

config({ path: [".env.local",".env"], quiet: true });
const migrationUrl = process.env.MIGRATION_DATABASE_URL;
const runtimeUrl = process.env.DATABASE_URL;
if (!migrationUrl || !runtimeUrl) {
  throw new Error("Set both database URLs for the browser tests.");
}

const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
const args = process.argv.slice(2);
const selected = args.some((arg) => arg === "--project" || arg.startsWith("--project="));
const outputProvided = args.some((arg) => arg === "--output" || arg.startsWith("--output="));
const invocations = selected || args.includes("--list") || args.includes("--help")
  ? [args]
  : ["chromium", "firefox", "webkit"].map((browser) => [
      ...args, "--project", browser, ...(outputProvided ? [] : ["--output", `test-results/${browser}`]),
    ]);

const operator = new pg.Client({ connectionString: migrationUrl, connectionTimeoutMillis: 4_000 });
await operator.connect();
try {
  for (const invocation of invocations) {
    const name = `assetflow_browser_${randomUUID().replaceAll("-", "")}`;
    const migration = new URL(migrationUrl);
    const runtime = new URL(runtimeUrl);
    migration.pathname = `/${name}`;
    runtime.pathname = `/${name}`;
    await operator.query(`CREATE DATABASE "${name}"`);
    try {
      await migrate(migration.href);
      const child = spawn(process.execPath, [cli, "test", ...invocation], {
        stdio: "inherit",
        env: { ...process.env, MIGRATION_DATABASE_URL: migration.href, DATABASE_URL: runtime.href },
      });
      const code = await new Promise<number>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (exitCode) => resolve(exitCode ?? 1));
      });
      if (code !== 0) process.exitCode = code;
    } finally {
      await operator.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    }
  }
} finally {
  await operator.end();
}
