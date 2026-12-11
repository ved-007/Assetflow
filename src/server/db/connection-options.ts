import type { PoolConfig } from "pg";
import { supabaseRootCa } from "./supabase-ca";

export function connectionOptions(connectionString: string): PoolConfig {
  const url = new URL(connectionString);
  if (!url.hostname.endsWith(".pooler.supabase.com")) {
    return { connectionString };
  }

  // pg's URL SSL options replace the explicit ssl object, discarding its CA.
  for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat", "ssl"]) {
    url.searchParams.delete(key);
  }
  return {
    connectionString: url.toString(),
    ssl: { ca: supabaseRootCa, rejectUnauthorized: true },
  };
}
