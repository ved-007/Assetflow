import { describe, expect, it } from "vitest";
import { connectionOptions } from "../../src/server/db/connection-options";

describe("database TLS", () => {
  it("verifies Supabase poolers using the supplied root CA", () => {
    const options = connectionOptions("postgresql://app:password@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres?sslmode=require&application_name=assetflow");
    expect(options.ssl).toMatchObject({ rejectUnauthorized: true });
    expect(options.ssl && typeof options.ssl === "object" && options.ssl.ca).toContain("BEGIN CERTIFICATE");
    expect(new URL(options.connectionString!).searchParams.has("sslmode")).toBe(false);
    expect(new URL(options.connectionString!).searchParams.get("application_name")).toBe("assetflow");
  });

  it("preserves local and other providers' connection settings", () => {
    for (const url of ["postgresql://app@localhost/db", "postgresql://app@pooler.supabase.com.example.org/db?sslmode=verify-full"]) {
      expect(connectionOptions(url)).toEqual({ connectionString: url });
    }
  });
});
