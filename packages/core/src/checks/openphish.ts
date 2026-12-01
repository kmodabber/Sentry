// OpenPhish feed check (STY-64, STY-FR-11, TC-06).
//
// The extension downloads the whole OpenPhish list from the Worker (C3 /v1/feeds/openphish),
// stores it, and refreshes it every 12 hours. Matching is done here, on the device, so nothing
// about the page being checked ever leaves the browser for this check.
//
// A listed URL is a feed hit when the page's address matches it (Google's canonical form, so
// case, escaping and fragments don't hide a match; scheme and query are ignored on top, since a
// phishing kit serves the same page over http and https with a different token per victim).
// A listed URL's host also counts, but only when the phisher owns that host: never on a
// well-known site, a free-hosting platform's own host, a shortener or a shared storage host,
// where one listed page would otherwise mark every page on docs.google.com, sites.google.com,
// bit.ly or s3.amazonaws.com Dangerous.
import type { Check, CheckResult, OpenPhishResponse } from "@sentry-ext/contracts";
import { OPENPHISH_REFRESH_SECONDS } from "@sentry-ext/contracts";
import { parseUrl } from "@sentry-ext/url-parser";
import type { WorkerClient } from "../worker-client";
import { HOSTING_PLATFORMS, KNOWN_SITES, KNOWN_SITES_EXCLUDE, SHORTENERS } from "../lists";
import { canonicalize } from "./safebrowsing";

/** Where the list is kept, e.g. chrome.storage.local. In Node and tests, memoryStore(). */
export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export function memoryStore(): KeyValueStore {
  const data = new Map<string, unknown>();
  return {
    get: async (key) => data.get(key),
    set: async (key, value) => void data.set(key, value),
  };
}

export const OPENPHISH_STORAGE_KEY = "openphish";
/** How old the stored list may get before it is downloaded again (C3: the Worker's own refresh). */
export const OPENPHISH_REFRESH_MS = OPENPHISH_REFRESH_SECONDS * 1000;

export const OPENPHISH_URL_REASON = "OpenPhish lists this page as phishing.";
export const OPENPHISH_HOST_REASON = "OpenPhish lists pages on this site as phishing.";

/** What is stored: the Worker's answer plus when this browser downloaded it. */
export interface StoredOpenPhishList extends OpenPhishResponse {
  /** Epoch ms. */
  fetchedAt: number;
}

/** Hosts shared by many unrelated people's pages, beyond the hosting/exclude lists' own hosts. */
const SHARED_HOSTS = new Set([
  "storage.googleapis.com",
  "firebasestorage.googleapis.com",
  "dl.dropboxusercontent.com",
  "ipfs.io",
  "cloudflare-ipfs.com",
  "gateway.pinata.cloud",
]);
/** Path-style S3 hosts: s3.amazonaws.com, s3.us-east-1.amazonaws.com, s3-eu-west-1.amazonaws.com. */
const S3_PATH_HOST = /^s3([.-][a-z0-9-]+)*\.amazonaws\.com$/;

const PLATFORM_HOSTS = new Set([...HOSTING_PLATFORMS, ...KNOWN_SITES_EXCLUDE]);

/**
 * True when one listed page on `host` means the whole host is the phisher's. False for hosts
 * that many unrelated people's pages share, where only the exact URL may match.
 */
export function hostIsOwnedByOnePublisher(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  if (PLATFORM_HOSTS.has(h) || SHARED_HOSTS.has(h) || S3_PATH_HOST.test(h)) return false;
  let domain: string | null;
  try {
    domain = parseUrl(`http://${h}/`).domain;
  } catch {
    return false; // not a host we can read: never match it as a whole host
  }
  if (domain && (KNOWN_SITES.has(domain) || SHORTENERS.has(domain))) return false;
  return true;
}

export interface OpenPhishMatch {
  match: "url" | "host";
}

/** The parsed list, built once per download. */
export interface OpenPhishIndex {
  updatedAt: string;
  size: number;
  find(url: string): OpenPhishMatch | null;
}

/** host + path, with and without the query: the keys a URL is looked up under. */
function keys(url: string): { host: string; withQuery: string; withoutQuery: string } | null {
  try {
    // Only real http(s) URLs: the feed is plain text and a stray line must not become a "host".
    if (!/^https?:$/.test(new URL(url).protocol)) return null;
    const c = canonicalize(url);
    if (!c.host) return null;
    const withoutQuery = `${c.host}${c.path}`;
    return {
      host: c.host,
      withoutQuery,
      withQuery: c.query === null ? withoutQuery : `${withoutQuery}?${c.query}`,
    };
  } catch {
    return null;
  }
}

export function buildOpenPhishIndex(list: OpenPhishResponse): OpenPhishIndex {
  const urls = new Set<string>();
  const hosts = new Set<string>();
  for (const listed of list.urls) {
    const k = keys(listed);
    if (!k) continue;
    urls.add(k.withQuery);
    urls.add(k.withoutQuery);
    if (hostIsOwnedByOnePublisher(k.host)) hosts.add(k.host);
  }
  return {
    updatedAt: list.updatedAt,
    size: list.urls.length,
    find(url) {
      const k = keys(url);
      if (!k) return null;
      if (urls.has(k.withQuery) || urls.has(k.withoutQuery)) return { match: "url" };
      if (hosts.has(k.host)) return { match: "host" };
      return null;
    },
  };
}

function isStoredList(v: unknown): v is StoredOpenPhishList {
  const o = v as StoredOpenPhishList | null;
  return (
    typeof o?.updatedAt === "string" &&
    typeof o.fetchedAt === "number" &&
    Array.isArray(o.urls) &&
    o.urls.every((u) => typeof u === "string")
  );
}

export interface OpenPhishFeed {
  /** Downloads the list from the Worker and stores it. Throws if the Worker can't be reached. */
  refresh(): Promise<void>;
  /**
   * The stored list, downloading it first if none is stored. A list older than 12 hours is
   * still used while a fresh one downloads in the background.
   */
  index(): Promise<OpenPhishIndex>;
}

export interface OpenPhishFeedOptions {
  worker: WorkerClient;
  store: KeyValueStore;
  now?: () => number;
}

export function createOpenPhishFeed({
  worker,
  store,
  now = Date.now,
}: OpenPhishFeedOptions): OpenPhishFeed {
  let current: { fetchedAt: number; index: OpenPhishIndex } | null = null;
  let inFlight: Promise<void> | null = null;

  function refresh(): Promise<void> {
    // One download at a time, however many checks ask for it.
    inFlight ??= (async () => {
      const answer = await worker.openPhish();
      if (!Array.isArray(answer?.urls) || typeof answer.updatedAt !== "string") {
        throw new Error("The Worker sent an OpenPhish list in the wrong shape.");
      }
      const stored: StoredOpenPhishList = {
        updatedAt: answer.updatedAt,
        urls: answer.urls,
        fetchedAt: now(),
      };
      await store.set(OPENPHISH_STORAGE_KEY, stored);
      current = { fetchedAt: stored.fetchedAt, index: buildOpenPhishIndex(stored) };
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  async function index(): Promise<OpenPhishIndex> {
    if (!current) {
      const stored = await store.get(OPENPHISH_STORAGE_KEY);
      if (isStoredList(stored)) {
        current = { fetchedAt: stored.fetchedAt, index: buildOpenPhishIndex(stored) };
      }
    }
    if (!current) {
      await refresh();
      return current!.index;
    }
    if (now() - current.fetchedAt >= OPENPHISH_REFRESH_MS) {
      // Old but usable: answer now, refresh for next time. A failed refresh keeps the old list.
      refresh().catch(() => undefined);
    }
    return current.index;
  }

  return { refresh, index };
}

/** The OpenPhish check. With no stored list and no Worker, it throws: shown as "error", never safe. */
export function createOpenPhishCheck(feed: OpenPhishFeed): Check {
  return {
    id: "openphish",
    timeoutMs: 3000,
    async check(url): Promise<CheckResult> {
      const index = await feed.index();
      const hit = index.find(url);
      if (!hit) {
        return { check: "openphish", signal: "ok", points: 0, reason: null, ms: 0 };
      }
      return {
        check: "openphish",
        signal: "danger",
        points: 100,
        feedHit: true,
        reason: hit.match === "url" ? OPENPHISH_URL_REASON : OPENPHISH_HOST_REASON,
        source: "openphish",
        evidence: { match: hit.match, listUpdatedAt: index.updatedAt },
        ms: 0,
      };
    },
  };
}
