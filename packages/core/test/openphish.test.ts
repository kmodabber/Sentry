// TC-06 (STY-64, STY-FR-11): the OpenPhish list is downloaded from the Worker, stored, refreshed
// every 12 hours, and matched on the device. Every URL here is typed only, never visited.
import { describe, expect, it, vi } from "vitest";
import type { OpenPhishResponse } from "@sentry-ext/contracts";
import {
  buildOpenPhishIndex,
  createOpenPhishCheck,
  createOpenPhishFeed,
  hostIsOwnedByOnePublisher,
  knownSiteCheck,
  memoryStore,
  OPENPHISH_HOST_REASON,
  OPENPHISH_REFRESH_MS,
  OPENPHISH_STORAGE_KEY,
  OPENPHISH_URL_REASON,
  runPipeline,
  type WorkerClient,
} from "../src";

const LIST: OpenPhishResponse = {
  updatedAt: "2026-11-30T12:00:00.000Z",
  urls: [
    "http://paypa1.com/login",
    "https://secure-interac-refund.weebly.com/deposit?token=abc123",
    "https://sites.google.com/view/rbc-verify-account",
    "https://docs.google.com/forms/d/e/1FAIpQLSfake/viewform",
    "https://bit.ly/3fakeLink",
    "https://s3.amazonaws.com/some-bucket/cra-refund.html",
    "https://storage.googleapis.com/other-bucket/td-login.html",
    "not a url",
  ],
};

function fakeWorker(answers: (OpenPhishResponse | Error)[] = [LIST]): WorkerClient & {
  openPhish: ReturnType<typeof vi.fn>;
} {
  const queue = [...answers];
  return {
    safeBrowsing: vi.fn(async () => ({ fullHashes: [] })),
    host: vi.fn(),
    openPhish: vi.fn(async () => {
      const next = queue.length > 1 ? queue.shift()! : queue[0]!;
      if (next instanceof Error) throw next;
      return next;
    }),
  } as never;
}

describe("buildOpenPhishIndex: matched on the device (TC-06)", () => {
  const index = buildOpenPhishIndex(LIST);

  it.each([
    ["the exact listed URL", "http://paypa1.com/login"],
    ["the other scheme", "https://paypa1.com/login"],
    ["different letter case in the host", "http://PAYPA1.com/login"],
    ["a fragment", "http://paypa1.com/login#step2"],
    ["a different per-victim token", "https://secure-interac-refund.weebly.com/deposit?token=zz9"],
    ["no query at all", "https://secure-interac-refund.weebly.com/deposit"],
    ["a listed page on a shared host", "https://sites.google.com/view/rbc-verify-account"],
    ["a listed short link", "https://bit.ly/3fakeLink"],
    ["a listed S3 object", "https://s3.amazonaws.com/some-bucket/cra-refund.html"],
  ])("matches the URL: %s", (_, url) => {
    expect(index.find(url)).toEqual({ match: "url" });
  });

  it.each([
    ["another page on a phisher's own domain", "http://paypa1.com/account/update"],
    [
      "another page on a phisher's free-hosting subdomain",
      "https://secure-interac-refund.weebly.com/",
    ],
  ])("matches the host: %s", (_, url) => {
    expect(index.find(url)).toEqual({ match: "host" });
  });

  it.each([
    ["another Google Sites page", "https://sites.google.com/view/my-bakery"],
    ["another Google Form", "https://docs.google.com/forms/d/e/somebody-else/viewform"],
    ["another short link", "https://bit.ly/someone-elses-link"],
    ["another S3 bucket", "https://s3.amazonaws.com/family-photos/index.html"],
    ["another Cloud Storage bucket", "https://storage.googleapis.com/a-dataset/readme.html"],
    ["an unlisted site", "https://example.com/login"],
    ["the real brand", "https://www.paypal.com/signin"],
  ])("never flags %s", (_, url) => {
    expect(index.find(url)).toBeNull();
  });

  it("skips listed lines that aren't URLs instead of failing", () => {
    expect(index.size).toBe(LIST.urls.length);
    expect(index.find("not a url")).toBeNull();
  });
});

describe("hostIsOwnedByOnePublisher", () => {
  it.each([
    ["paypa1.com", true],
    ["secure-interac-refund.weebly.com", true],
    ["evil.netlify.app", true],
    ["sites.google.com", false],
    ["docs.google.com", false],
    ["www.dropbox.com", false],
    ["bit.ly", false],
    ["weebly.com", false],
    ["s3.us-east-1.amazonaws.com", false],
    ["storage.googleapis.com", false],
  ])("%s -> %s", (host, owned) => {
    expect(hostIsOwnedByOnePublisher(host)).toBe(owned);
  });
});

describe("createOpenPhishFeed: download, store, refresh every 12 hours (TC-06)", () => {
  it("downloads the list from the Worker and stores it when none is stored", async () => {
    const worker = fakeWorker();
    const store = memoryStore();
    const feed = createOpenPhishFeed({ worker, store, now: () => 1_000 });
    const index = await feed.index();
    expect(worker.openPhish).toHaveBeenCalledTimes(1);
    expect(index.find("http://paypa1.com/login")).not.toBeNull();
    expect(await store.get(OPENPHISH_STORAGE_KEY)).toEqual({ ...LIST, fetchedAt: 1_000 });
  });

  it("uses the stored list without downloading again (e.g. after the browser restarts)", async () => {
    const store = memoryStore();
    await store.set(OPENPHISH_STORAGE_KEY, { ...LIST, fetchedAt: 1_000 });
    const worker = fakeWorker();
    const feed = createOpenPhishFeed({ worker, store, now: () => 1_000 + 60_000 });
    expect((await feed.index()).find("http://paypa1.com/login")).not.toBeNull();
    expect(worker.openPhish).not.toHaveBeenCalled();
  });

  it("downloads again once 12 hours have passed, and uses the new list", async () => {
    let t = 0;
    const newer: OpenPhishResponse = {
      updatedAt: "2026-12-01T00:00:00Z",
      urls: ["http://new-phish.example/x"],
    };
    const worker = fakeWorker([LIST, newer]);
    const store = memoryStore();
    const feed = createOpenPhishFeed({ worker, store, now: () => t });

    await feed.index();
    t = OPENPHISH_REFRESH_MS - 1;
    await feed.index();
    expect(worker.openPhish).toHaveBeenCalledTimes(1);

    t = OPENPHISH_REFRESH_MS;
    await feed.index(); // answers from the old list, refreshes in the background
    await vi.waitFor(async () =>
      expect(((await store.get(OPENPHISH_STORAGE_KEY)) as OpenPhishResponse).updatedAt).toBe(
        newer.updatedAt,
      ),
    );
    expect((await feed.index()).find("http://new-phish.example/x")).toEqual({ match: "url" });
  });

  it("refresh() downloads and stores on demand (the 12-hour alarm calls it)", async () => {
    const worker = fakeWorker();
    const store = memoryStore();
    await createOpenPhishFeed({ worker, store, now: () => 5 }).refresh();
    expect(await store.get(OPENPHISH_STORAGE_KEY)).toMatchObject({ fetchedAt: 5 });
  });

  it("keeps the old list when a refresh fails", async () => {
    let t = 0;
    const worker = fakeWorker([LIST, new Error("Worker down")]);
    const feed = createOpenPhishFeed({ worker, store: memoryStore(), now: () => t });
    await feed.index();
    t = OPENPHISH_REFRESH_MS;
    const index = await feed.index();
    await expect(feed.refresh()).rejects.toThrow();
    expect(index.find("http://paypa1.com/login")).not.toBeNull();
    expect((await feed.index()).find("http://paypa1.com/login")).not.toBeNull();
  });

  it("downloads only once when several checks ask at the same time", async () => {
    const worker = fakeWorker();
    const feed = createOpenPhishFeed({ worker, store: memoryStore() });
    await Promise.all([feed.index(), feed.index(), feed.index()]);
    expect(worker.openPhish).toHaveBeenCalledTimes(1);
  });

  it("ignores a stored value in the wrong shape and downloads instead", async () => {
    const store = memoryStore();
    await store.set(OPENPHISH_STORAGE_KEY, { urls: "nope" });
    const worker = fakeWorker();
    await createOpenPhishFeed({ worker, store }).index();
    expect(worker.openPhish).toHaveBeenCalledTimes(1);
  });
});

describe("createOpenPhishCheck (TC-06)", () => {
  const check = (worker = fakeWorker()) =>
    createOpenPhishCheck(createOpenPhishFeed({ worker, store: memoryStore() }));

  it("known-bad: a listed URL is a feed hit naming OpenPhish", async () => {
    const r = await check().check("http://paypa1.com/login", {});
    expect(r).toMatchObject({
      check: "openphish",
      signal: "danger",
      points: 100,
      feedHit: true,
      source: "openphish",
      reason: OPENPHISH_URL_REASON,
      evidence: { match: "url", listUpdatedAt: LIST.updatedAt },
    });
  });

  it("a page on a listed phisher's host is a feed hit with the host reason", async () => {
    const r = await check().check("http://paypa1.com/account", {});
    expect(r).toMatchObject({
      feedHit: true,
      reason: OPENPHISH_HOST_REASON,
      evidence: { match: "host" },
    });
  });

  it("known-good: an unlisted page is ok, with no reason and no feed hit", async () => {
    const r = await check().check("https://www.paypal.com/", {});
    expect(r).toMatchObject({ signal: "ok", points: 0, reason: null });
    expect(r.feedHit).toBeUndefined();
  });

  it("with no stored list and the Worker down, the pipeline shows it as an error, never as safe", async () => {
    const v = await runPipeline({
      url: "http://paypa1.com/login",
      checks: [check(fakeWorker([new Error("Worker down")]))],
      version: "test",
    });
    expect(v.missing).toEqual(["openphish"]);
    expect(v.partial).toBe(true);
  });

  it("a feed hit is Dangerous even on a well-known site (the known-sites cap never hides it)", async () => {
    const worker = fakeWorker([
      { updatedAt: LIST.updatedAt, urls: ["https://sites.google.com/view/rbc-verify-account"] },
    ]);
    const v = await runPipeline({
      url: "https://sites.google.com/view/rbc-verify-account",
      checks: [check(worker), knownSiteCheck],
      version: "test",
    });
    expect(v.verdict).toBe("dangerous");
    expect(v.reasons[0]).toEqual({
      text: OPENPHISH_URL_REASON,
      check: "openphish",
      source: "openphish",
    });
  });
});
