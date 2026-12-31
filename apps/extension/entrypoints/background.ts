import {
  createChecks,
  createOpenPhishFeed,
  createWorkerClient,
  DEPLOYED_WORKER_URL,
  OPENPHISH_REFRESH_MS,
  runPipeline,
  type KeyValueStore,
} from "@sentry-ext/core";
import type { Verdict } from "@sentry-ext/contracts";
import { openWelcomeOnInstall } from "@/utils/first-run";

export type CheckPageMessage = { type: "check-page"; url: string };

// No model ships yet; Ethan Rajack's model.json version replaces this in Stage 2.
const MODEL_VERSION = "none";

// The deployed Worker (STY-62, DEPLOYED_WORKER_URL) holds the keys.
// `pnpm dev` uses the local fake Worker (pnpm worker:fake); production builds use the deployed
// one. Set WXT_WORKER_URL in apps/extension/.env to override either.
const WORKER_URL: string =
  import.meta.env.WXT_WORKER_URL ??
  (import.meta.env.DEV ? "http://localhost:8787" : DEPLOYED_WORKER_URL);
const WORKER = createWorkerClient(WORKER_URL);

// The OpenPhish list (STY-64) lives in chrome.storage.local, so it survives the service worker
// being stopped, and is refreshed every 12 hours by an alarm. Matching happens on the device.
const LOCAL_STORE: KeyValueStore = {
  get: async (key) => (await browser.storage.local.get(key))[key],
  set: (key, value) => browser.storage.local.set({ [key]: value }),
};
const OPENPHISH = createOpenPhishFeed({ worker: WORKER, store: LOCAL_STORE });
const OPENPHISH_ALARM = "openphish-refresh";

// One instance for the background's lifetime, so its Safe Browsing cache is shared by all checks.
// The list itself lives in @sentry-ext/core so the evaluation script (STY-FR-40) runs the same one.
const CHECKS = createChecks({ worker: WORKER, openPhish: OPENPHISH });

/** Download the list now (ignoring failures: the next alarm or check tries again). */
function refreshOpenPhish(): void {
  OPENPHISH.refresh().catch(() => undefined);
}

export default defineBackground(() => {
  // On install and every browser start: make sure the 12-hour alarm exists and the list is
  // there, so the first click doesn't wait for a download.
  const schedule = () => {
    browser.alarms.create(OPENPHISH_ALARM, { periodInMinutes: OPENPHISH_REFRESH_MS / 60_000 });
    refreshOpenPhish();
  };
  browser.runtime.onInstalled.addListener((details) => {
    schedule();
    // First-run page (STY-87): fresh installs only, never updates. tabs.create needs no permission.
    openWelcomeOnInstall(details, () =>
      browser.tabs.create({ url: browser.runtime.getURL("/welcome.html") }),
    ).catch(() => undefined);
  });
  browser.runtime.onStartup.addListener(schedule);
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === OPENPHISH_ALARM) refreshOpenPhish();
  });

  browser.runtime.onMessage.addListener((msg: CheckPageMessage, _sender, sendResponse) => {
    if (msg?.type !== "check-page") return;
    checkPage(msg.url).then(sendResponse);
    return true; // keep the channel open for the async response
  });
});

async function checkPage(url: string): Promise<Verdict | { error: string }> {
  try {
    // Every check is real now: Safe Browsing (STY-63), lookalike (STY-68), disguised
    // characters (STY-69), brand-in-the-wrong-place (STY-70) and red flags (STY-71).
    return await runPipeline({
      url,
      checks: CHECKS,
      version: `${browser.runtime.getManifest().version}/${MODEL_VERSION}`,
    });
  } catch {
    return { error: "PhishClaw can't check this kind of page." };
  }
}
