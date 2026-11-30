// Runs the real pipeline over test rows (STY-FR-40). Feeds on calls the Worker, so rows go one at a
// time and Worker calls are spaced out to stay under its 60-a-minute limit (C3). Feeds off is
// on-device only and runs in parallel.
import type { WorkerClient } from "@sentry-ext/core";
import { createChecks, FEED_CHECK_IDS, runPipeline } from "@sentry-ext/core";
import type { Verdict } from "@sentry-ext/contracts";
import type { Outcome } from "./metrics";
import type { TestRow } from "./testset";

export const EVAL_VERSION = "eval/none";

export interface RunOptions {
  feeds: boolean;
  /** Required when feeds is true. */
  worker?: WorkerClient;
  /** Smallest gap between two Worker calls. 1,100 ms keeps under 60 a minute. */
  minIntervalMs?: number;
  /** How long to wait before re-running a row whose feed check failed (e.g. a 429). */
  retryWaitMs?: number;
  /** Times a row is re-run when a feed check failed. After that it counts as partial. */
  retries?: number;
  /** Rows at a time when feeds are off. */
  concurrency?: number;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Wraps a Worker client so no two calls start less than `minIntervalMs` apart. */
export function paced(
  worker: WorkerClient,
  minIntervalMs: number,
  sleep: (ms: number) => Promise<void> = defaultSleep,
  now: () => number = Date.now,
): WorkerClient {
  let next = 0;
  async function slot(): Promise<void> {
    const wait = next - now();
    next = Math.max(now(), next) + minIntervalMs;
    if (wait > 0) await sleep(wait);
  }
  return {
    safeBrowsing: async (p) => (await slot(), worker.safeBrowsing(p)),
    host: async (h) => (await slot(), worker.host(h)),
    openPhish: async () => (await slot(), worker.openPhish()),
  };
}

export function toOutcome(row: TestRow, v: Verdict): Outcome {
  return {
    id: row.id,
    label: row.label,
    slice: row.slice,
    verdict: v.verdict,
    score: v.score,
    partial: v.partial,
    missing: v.missing,
    reasons: v.reasons.map((r) => r.check),
  };
}

/** A URL the pipeline can't parse gets no verdict; it is reported, not silently scored. */
export interface Unscored {
  id: string;
  label: TestRow["label"];
}

export interface RunResult {
  outcomes: Outcome[];
  unscored: Unscored[];
}

export async function runRows(rows: readonly TestRow[], opts: RunOptions): Promise<RunResult> {
  const sleep = opts.sleep ?? defaultSleep;
  if (opts.feeds && !opts.worker) throw new Error("Feeds on needs a Worker client.");
  const worker = opts.worker && paced(opts.worker, opts.minIntervalMs ?? 1_100, sleep);
  // One check list for the whole run, like the extension, so the Safe Browsing cache is shared.
  const checks = createChecks({ worker, feeds: opts.feeds });

  const outcomes: Outcome[] = [];
  const unscored: Unscored[] = [];
  let done = 0;

  async function one(row: TestRow): Promise<void> {
    let verdict: Verdict | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        verdict = await runPipeline({ url: row.url, checks, version: EVAL_VERSION });
      } catch {
        break; // parseUrl threw: not a URL the extension could check either
      }
      const feedFailed = verdict.missing.some((id) => FEED_CHECK_IDS.includes(id));
      if (!opts.feeds || !feedFailed || attempt >= (opts.retries ?? 2)) break;
      await sleep(opts.retryWaitMs ?? 61_000);
    }
    if (verdict) outcomes.push(toOutcome(row, verdict));
    else unscored.push({ id: row.id, label: row.label });
    opts.onProgress?.(++done, rows.length);
  }

  if (opts.feeds) {
    for (const row of rows) await one(row);
  } else {
    const size = opts.concurrency ?? 50;
    for (let i = 0; i < rows.length; i += size) {
      await Promise.all(rows.slice(i, i + size).map(one));
    }
  }
  // Keep test-set order regardless of which row finished first.
  const order = new Map(rows.map((r, i) => [r.id, i]));
  outcomes.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return { outcomes, unscored };
}
