// TC-17 (STY-87, STY-FR-34): on a fresh install, the first-run page opens by itself and has
// all four sections. Loads the built extension from .output/chrome-mv3 (run pnpm build first).
import { chromium, expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXTENSION_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.output/chrome-mv3",
);

test("TC-17: the first-run page opens on install with all four sections", async () => {
  expect(existsSync(EXTENSION_DIR), "Run pnpm build first").toBe(true);

  // A fresh profile each run, so the extension is a fresh install. "chromium" is new headless
  // mode, the only headless mode that loads extensions.
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`],
  });
  try {
    const isWelcome = (url: string) =>
      url.startsWith("chrome-extension://") && url.endsWith("/welcome.html");
    const page =
      context.pages().find((p) => isWelcome(p.url())) ??
      (await context.waitForEvent("page", { predicate: (p) => isWelcome(p.url()) }));
    await page.waitForLoadState();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome to PhishClaw");
    for (const name of [
      "What PhishClaw does",
      "What is sent, and where",
      "No check is perfect",
      "Google Safe Browsing",
    ]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await expect(page.getByText(/^No check is perfect\. PhishClaw can miss/)).toBeVisible();
    await expect(page.getByText("Advisory provided by Google")).toBeVisible();
  } finally {
    await context.close();
  }
});
