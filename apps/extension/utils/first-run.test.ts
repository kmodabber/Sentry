import { describe, expect, it, vi } from "vitest";
import { openWelcomeOnInstall } from "./first-run";

describe("openWelcomeOnInstall (STY-FR-34, TC-17)", () => {
  it("opens the first-run page on a fresh install", async () => {
    const openWelcome = vi.fn().mockResolvedValue(undefined);
    await openWelcomeOnInstall({ reason: "install" }, openWelcome);
    expect(openWelcome).toHaveBeenCalledOnce();
  });

  it.each(["update", "chrome_update", "shared_module_update"])(
    "does nothing on %s",
    async (reason) => {
      const openWelcome = vi.fn().mockResolvedValue(undefined);
      await openWelcomeOnInstall({ reason }, openWelcome);
      expect(openWelcome).not.toHaveBeenCalled();
    },
  );
});
