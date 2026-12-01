import { describe, expect, it, vi } from "vitest";
import type { WorkerClient } from "@sentry-ext/core";
import { SB_TEST_URLS } from "@sentry-ext/contracts";
import { formatReport, parseArgs } from "../src/cli";
import { metrics, report, type Outcome } from "../src/metrics";
import { paced, runRows } from "../src/run";
import { parseCsv, parseTestSet, refang, type TestRow } from "../src/testset";

const HEADER = "id,url_defanged,label,source,collected_on,brand,slice";

describe("test set reader", () => {
  it("refangs scheme and host dots", () => {
    expect(refang("hxxps://login[.]example[.]com/a.b")).toBe("https://login.example.com/a.b");
    expect(refang("HXXP://x[.]ca/")).toBe("http://x.ca/");
    expect(refang("https://example.com/")).toBeNull();
  });

  it("parses quoted fields with commas and quotes", () => {
    expect(parseCsv('a,"b,c","d""e"\r\n1,2,3\n')).toEqual([
      ["a", "b,c", 'd"e'],
      ["1", "2", "3"],
    ]);
  });

  it("reads rows and refangs in memory", () => {
    const rows = parseTestSet(
      `${HEADER}\nv1-1,"hxxps://a[.]com/x?q=1,2",phish,openphish,2026-11-20,paypal,general\n`,
    );
    expect(rows).toEqual([
      {
        id: "v1-1",
        url: "https://a.com/x?q=1,2",
        label: "phish",
        slice: "general",
        brand: "paypal",
      },
    ]);
  });

  it("rejects a wrong header", () => {
    expect(() => parseTestSet("id,url,label\n")).toThrow(/header/);
  });

  it.each([
    ["a live URL", "v1-1,https://evil[.]com/,phish,openphish,2026-11-20,,general"],
    ["a bad label", "v1-1,hxxps://evil[.]com/,bad,openphish,2026-11-20,,general"],
    ["a bad slice", "v1-1,hxxps://evil[.]com/,phish,openphish,2026-11-20,,other"],
  ])("rejects %s by row number, never echoing the URL", (_, line) => {
    let message = "";
    try {
      parseTestSet(`${HEADER}\n${line}\n`);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/^Row 2:/);
    expect(message).not.toContain("evil");
  });
});

function outcome(over: Partial<Outcome>): Outcome {
  return {
    id: "x",
    label: "phish",
    slice: "general",
    verdict: "dangerous",
    score: 80,
    partial: false,
    missing: [],
    reasons: [],
    ...over,
  };
}

describe("metrics (TC-14)", () => {
  const outcomes = [
    outcome({ label: "phish", verdict: "dangerous" }),
    outcome({ label: "phish", verdict: "suspicious" }),
    outcome({ label: "phish", verdict: "likely_safe" }),
    outcome({ label: "phish", verdict: "dangerous", partial: true }),
    outcome({ label: "benign", verdict: "suspicious", slice: "hard_benign" }),
    outcome({ label: "benign", verdict: "likely_safe" }),
    outcome({ label: "benign", verdict: "likely_safe" }),
    outcome({ label: "benign", verdict: "likely_safe" }),
  ];

  it("counts every verdict by label, with its phishing share", () => {
    const m = metrics(outcomes);
    expect(m.byVerdict).toEqual({
      likely_safe: { phish: 1, benign: 3, phishShare: 0.25 },
      suspicious: { phish: 1, benign: 1, phishShare: 0.5 },
      dangerous: { phish: 2, benign: 0, phishShare: 1 },
    });
    expect(m.partial).toBe(1);
  });

  it("flags at suspicious+ and at dangerous", () => {
    const { suspicious, dangerous } = metrics(outcomes).flagged;
    expect(suspicious).toEqual({
      phish: 4,
      benign: 4,
      caught: 3,
      falseAlarms: 1,
      detection: 0.75,
      falseAlarmRate: 0.25,
      precision: 0.75,
    });
    expect(dangerous).toMatchObject({ caught: 2, falseAlarms: 0, detection: 0.5, precision: 1 });
  });

  it("gives null, not 0 or NaN, when a rate has nothing to divide by", () => {
    const { flagged } = metrics([outcome({ label: "benign", verdict: "likely_safe" })]);
    expect(flagged.suspicious).toMatchObject({
      detection: null,
      falseAlarmRate: 0,
      precision: null,
    });
  });

  it("breaks the report down by slice", () => {
    const r = report(outcomes);
    expect(Object.keys(r.bySlice)).toEqual(["general", "hard_benign"]);
    expect(r.bySlice.hard_benign?.flagged.suspicious.falseAlarmRate).toBe(1);
  });

  it("prints n/a rather than a fake percentage", () => {
    const text = formatReport(
      "t",
      report([outcome({ label: "benign", verdict: "likely_safe" })]),
      0,
    );
    expect(text).toContain("n/a");
    expect(text).not.toContain("NaN");
  });
});

const row = (id: string, url: string, label: TestRow["label"]): TestRow => ({
  id,
  url,
  label,
  slice: "general",
  brand: "",
});

/** A Worker whose Safe Browsing and OpenPhish list nothing. */
function fakeWorker(over: Partial<WorkerClient> = {}): WorkerClient {
  return {
    safeBrowsing: vi.fn(async () => ({ fullHashes: [] })),
    host: vi.fn(),
    openPhish: vi.fn(async () => ({ updatedAt: "2026-11-30T00:00:00Z", urls: [] })),
    ...over,
  } as WorkerClient;
}

const noSleep = () => Promise.resolve();

describe("runRows: the real pipeline (TC-14)", () => {
  const rows = [
    row("bad", "https://login.paypa1.com/", "phish"),
    row("good", "https://www.google.com/", "benign"),
  ];

  it("feeds off runs on-device checks only and never calls the Worker", async () => {
    const worker = fakeWorker();
    const { outcomes } = await runRows(rows, { feeds: false, worker });
    expect(outcomes.map((o) => [o.id, o.verdict])).toEqual([
      ["bad", "dangerous"],
      ["good", "likely_safe"],
    ]);
    expect(outcomes[1]?.reasons[0]).toBe("known_site");
    expect(worker.safeBrowsing).not.toHaveBeenCalled();
    expect(worker.openPhish).not.toHaveBeenCalled();
  });

  it("feeds on calls Safe Browsing for each row", async () => {
    const worker = fakeWorker();
    const { outcomes } = await runRows(rows, { feeds: true, worker, sleep: noSleep });
    expect(worker.safeBrowsing).toHaveBeenCalled();
    // The OpenPhish list is downloaded once for the whole run, then matched locally.
    expect(worker.openPhish).toHaveBeenCalledTimes(1);
    expect(outcomes.every((o) => !o.partial)).toBe(true);
  });

  it("re-runs a row whose feed check failed, then counts it partial", async () => {
    const worker = fakeWorker({
      safeBrowsing: vi.fn(async () => Promise.reject(new Error("429"))),
    });
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const { outcomes } = await runRows([row("r", SB_TEST_URLS[0]!.url, "phish")], {
      feeds: true,
      worker,
      sleep,
      retries: 2,
      retryWaitMs: 5,
    });
    expect(sleep).toHaveBeenCalledWith(5);
    expect(sleep.mock.calls.filter(([ms]) => ms === 5)).toHaveLength(2);
    expect(outcomes[0]).toMatchObject({ partial: true, missing: ["safebrowsing"] });
  });

  it("feeds on without a Worker is an error, not a silent feeds-off run", async () => {
    await expect(runRows(rows, { feeds: true })).rejects.toThrow(/Worker/);
  });
});

describe("paced", () => {
  it("spaces calls at least minIntervalMs apart", async () => {
    let t = 0;
    const waits: number[] = [];
    const sleep = async (ms: number) => {
      waits.push(ms);
      t += ms;
    };
    const worker = paced(fakeWorker(), 1000, sleep, () => t);
    await worker.safeBrowsing([]);
    await worker.safeBrowsing([]);
    t += 300;
    await worker.safeBrowsing([]);
    expect(waits).toEqual([1000, 700]);
  });
});

describe("parseArgs", () => {
  it("defaults to both feed modes and the deployed Worker", () => {
    expect(parseArgs(["eval/testset_v1.csv"])).toMatchObject({
      testset: "eval/testset_v1.csv",
      feeds: "both",
      worker: expect.stringContaining("workers.dev"),
      out: null,
    });
  });

  it.each([[[]], [["x.csv", "--feeds", "sometimes"]], [["x.csv", "--nope"]], [["x.csv", "--out"]]])(
    "rejects %j",
    (argv) => expect(() => parseArgs(argv)).toThrow(),
  );
});
