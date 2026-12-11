import { describe, expect, it } from "vitest";
import { configSchema } from "../../src/server/config";

const env = {
  DATABASE_URL: "postgresql://app@localhost/assetflow",
  BETTER_AUTH_URL: "https://assetflow.example",
  BETTER_AUTH_SECRET: "a".repeat(64),
  JOB_SECRET: "b".repeat(64),
  STORAGE_ENDPOINT: "http://localhost:9000",
  STORAGE_BUCKET: "assetflow-private",
  STORAGE_ACCESS_KEY: "local", STORAGE_SECRET_KEY: "local",
  SMTP_URL: "smtp://localhost:1025", MAIL_FROM: "assetflow@example.test",
};

describe("deployment configuration", () => {
  it("normalizes approved domains and accepts disabling enrollment", () => {
    expect([...configSchema.parse({ ...env, ORGANIZATION_DOMAINS: " AssetFlow.COM, " }).ORGANIZATION_DOMAINS]).toEqual(["assetflow.com"]);
    expect(configSchema.parse({ ...env, ORGANIZATION_DOMAINS: "", MAIL_ENABLED: "false" }).ORGANIZATION_DOMAINS.size).toBe(0);
    expect(configSchema.parse({ ...env, MAIL_ENABLED: "false" }).MAIL_ENABLED).toBe(false);
  });

  it.each(["@assetflow.com", "https://assetflow.com", "assetflow..com", "assetflow.com/path", "-assetflow.com"])("rejects malformed allowlist %s", (domain) => {
    expect(configSchema.safeParse({ ...env, ORGANIZATION_DOMAINS: domain }).success).toBe(false);
  });

  it("normalizes individual enrollment addresses and rejects invalid addresses", () => {
    expect([...configSchema.parse({ ...env, ORGANIZATION_EMAILS: " Person@Example.com " }).ORGANIZATION_EMAILS]).toEqual(["person@example.com"]);
    expect(configSchema.safeParse({ ...env, ORGANIZATION_EMAILS: "invalid" }).success).toBe(false);
  });

  it("rejects weak secrets and invalid pool limits", () => {
    expect(configSchema.safeParse({ ...env, JOB_SECRET: "short" }).success).toBe(false);
    expect(configSchema.safeParse({ ...env, DATABASE_POOL_MAX: 0 }).success).toBe(false);
    expect(configSchema.safeParse({ ...env, DATABASE_POOL_MAX: 21 }).success).toBe(false);
  });
});
