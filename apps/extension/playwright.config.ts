import { defineConfig } from "@playwright/test";

// End-to-end tests load the built extension (pnpm build first) into Chromium.
// Files end in .e2e.ts so Vitest's *.test.ts / *.spec.ts pattern never picks them up.
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
});
