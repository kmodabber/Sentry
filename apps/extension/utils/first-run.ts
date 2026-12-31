// First-run page (STY-87, STY-FR-34, TC-17): opens once, on a fresh install, never on updates.
// Kept apart from background.ts so it can be tested without a browser.

/** Calls `openWelcome` when `reason` is "install". Updates and Chrome updates do nothing. */
export async function openWelcomeOnInstall(
  details: { reason: string },
  openWelcome: () => Promise<unknown>,
): Promise<void> {
  if (details.reason !== "install") return;
  await openWelcome();
}
