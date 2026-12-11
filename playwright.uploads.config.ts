import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  testDir: "./tests/infra",
  projects: base.projects?.filter(({ name }) => name === "chromium"),
});
