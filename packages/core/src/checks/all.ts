// The one list of checks the extension runs (STY-FR-40): the background page and the evaluation
// script both build their pipeline from here, so the numbers measure what users actually get.
import type { Check, CheckId } from "@sentry-ext/contracts";
import type { WorkerClient } from "../worker-client";
import { createBrandMisuseCheck } from "./brand-misuse";
import { createDisguisedCharactersCheck } from "./disguised-characters";
import { knownSiteCheck } from "./known-site";
import { createLookalikeCheck } from "./lookalike";
import {
  createOpenPhishCheck,
  createOpenPhishFeed,
  memoryStore,
  type OpenPhishFeed,
} from "./openphish";
import { redFlagsCheck } from "./red-flags";
import { createSafeBrowsingCheck } from "./safebrowsing";

/** The deployed Worker (STY-62). Its URL isn't secret: it ships in every build. */
export const DEPLOYED_WORKER_URL = "https://phishclaw-worker.phishclaw-wcs.workers.dev";

/** Checks that look the URL up in a threat feed and can set feedHit. */
export const FEED_CHECK_IDS: readonly CheckId[] = ["safebrowsing", "openphish", "urlhaus"];

export interface ChecksOptions {
  /** The Worker the feed checks call. Omit it (or set feeds: false) for on-device checks only. */
  worker?: WorkerClient;
  /** False leaves out every feed check: the "new pages" setup, where no feed knows the URL yet. */
  feeds?: boolean;
  /**
   * The OpenPhish list (STY-64). The extension passes one backed by chrome.storage.local so it
   * can also refresh it on a 12-hour alarm; otherwise the list is kept in memory.
   */
  openPhish?: OpenPhishFeed;
}

/** Every check the extension runs, in a fresh instance (each feed check keeps its own cache). */
export function createChecks({ worker, feeds = true, openPhish }: ChecksOptions = {}): Check[] {
  const feedChecks =
    feeds && worker
      ? [
          createSafeBrowsingCheck(worker),
          createOpenPhishCheck(openPhish ?? createOpenPhishFeed({ worker, store: memoryStore() })),
        ]
      : [];
  // Same order as the extension always used: ties between reasons keep this order.
  return [
    redFlagsCheck,
    ...feedChecks,
    createLookalikeCheck(),
    createDisguisedCharactersCheck(),
    createBrandMisuseCheck(),
    knownSiteCheck,
  ];
}
