import { cp,access } from "node:fs/promises";
import { loadEnvFile } from "node:process";

for (const file of [".env.local",".env"]) {
  try { await access(file); loadEnvFile(file); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

await cp(".next/static",".next/standalone/.next/static",{recursive:true});
try { await cp("public",".next/standalone/public",{recursive:true}); }
catch (error) { if (error.code !== "ENOENT") throw error; }

process.env.NODE_ENV = "production";
process.env.HOSTNAME ??= "127.0.0.1";
await import("../.next/standalone/server.js");
