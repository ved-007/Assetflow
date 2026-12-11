import { config } from "dotenv";
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

config({ path: [".env.local", ".env"], quiet: true });

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src",import.meta.url)) } },
  test: {
    include: ["tests/{unit,integration}/**/*.test.ts"],
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
