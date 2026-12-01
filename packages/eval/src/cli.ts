/**
 * System evaluation (STY-FR-40, TC-14): scores the whole PhishClaw pipeline on a C6 test set, with
 * feeds on and with feeds off (the "new pages" number), and reports detection, false alarms and
 * precision per verdict, overall and per slice.
 *
 * Usage (from the repo root):
 *   pnpm evaluate eval/testset_v1.csv [--feeds both|on|off] [--worker URL] [--out report.json]
 *
 * Feeds on calls the Worker (deployed by default), at most ~55 calls a minute, so a few hundred
 * rows take several minutes. Only Safe Browsing hash prefixes leave the machine, as in the
 * extension. Nothing printed or written contains a URL (doc 09): rows are named by id.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { createWorkerClient, DEPLOYED_WORKER_URL } from "@sentry-ext/core";
import { report, VERDICTS, type FlagLevel, type Metrics, type Rates, type Report } from "./metrics";
import { EVAL_VERSION, runRows, type RunResult } from "./run";
import { parseTestSet } from "./testset";

const USAGE =
  "Usage: pnpm evaluate <testset.csv> [--feeds both|on|off] [--worker URL] [--out report.json]";

interface Args {
  testset: string;
  feeds: "both" | "on" | "off";
  worker: string;
  out: string | null;
}

export function parseArgs(argv: readonly string[]): Args {
  const args: Args = { testset: "", feeds: "both", worker: DEPLOYED_WORKER_URL, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value.\n${USAGE}`);
      return v;
    };
    if (a === "--feeds") {
      const v = value();
      if (v !== "both" && v !== "on" && v !== "off") throw new Error(`--feeds: ${v}?\n${USAGE}`);
      args.feeds = v;
    } else if (a === "--worker") args.worker = value();
    else if (a === "--out") args.out = value();
    else if (a.startsWith("--")) throw new Error(`Unknown option ${a}\n${USAGE}`);
    else args.testset = a;
  }
  if (!args.testset) throw new Error(USAGE);
  return args;
}

const pct = (x: number | null) => (x === null ? "  n/a" : `${(x * 100).toFixed(1)}%`);
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const padL = (s: string | number, n: number) => String(s).padStart(n);

function rateCell(r: Rates, kind: "detection" | "falseAlarms"): string {
  return kind === "detection"
    ? `${pct(r.detection)} (${r.caught}/${r.phish})`
    : `${pct(r.falseAlarmRate)} (${r.falseAlarms}/${r.benign})`;
}

const LEVELS: [FlagLevel, string][] = [
  ["suspicious", "suspicious+"],
  ["dangerous", "dangerous"],
];

function flaggedTable(m: Metrics, indent = ""): string[] {
  const lines = [
    `${indent}${pad("Flagged at", 13)}${pad("Detection", 20)}${pad("False alarms", 20)}Precision`,
  ];
  for (const [level, name] of LEVELS) {
    const r = m.flagged[level];
    lines.push(
      `${indent}${pad(name, 13)}${pad(rateCell(r, "detection"), 20)}${pad(rateCell(r, "falseAlarms"), 20)}${pct(r.precision)}`,
    );
  }
  return lines;
}

export function formatReport(title: string, r: Report, unscored: number): string {
  const lines = [
    `== ${title} ==`,
    "",
    `${pad("Verdict", 13)}${padL("Phish", 7)}${padL("Benign", 8)}  % phishing`,
  ];
  for (const v of VERDICTS) {
    const row = r.byVerdict[v];
    lines.push(`${pad(v, 13)}${padL(row.phish, 7)}${padL(row.benign, 8)}  ${pct(row.phishShare)}`);
  }
  lines.push("", ...flaggedTable(r));
  for (const [slice, m] of Object.entries(r.bySlice)) {
    lines.push("", `Slice ${slice} (${m.rows} rows)`, ...flaggedTable(m, "  "));
  }
  lines.push("", `Partial verdicts (a check failed): ${r.partial}`);
  if (unscored > 0) lines.push(`Rows the pipeline could not check: ${unscored}`);
  return lines.join("\n");
}

export async function main(argv: readonly string[]): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  // pnpm runs the script inside packages/eval; resolve paths against where it was typed.
  const base = process.env.INIT_CWD ?? process.cwd();
  const testsetPath = resolve(base, args.testset);
  const rows = parseTestSet(readFileSync(testsetPath, "utf8"));
  const phish = rows.filter((r) => r.label === "phish").length;
  console.log(
    `PhishClaw evaluation · ${basename(testsetPath)} · ${rows.length} rows (${phish} phish, ${rows.length - phish} benign)\n`,
  );

  const runs: Record<string, { worker?: string; report: Report } & RunResult> = {};
  const progress = (label: string) => (done: number, total: number) => {
    if (done % 25 === 0 || done === total) process.stderr.write(`\r${label}: ${done}/${total}`);
    if (done === total) process.stderr.write("\n");
  };

  if (args.feeds !== "on") {
    const result = await runRows(rows, { feeds: false, onProgress: progress("feeds off") });
    runs.feeds_off = { ...result, report: report(result.outcomes) };
  }
  if (args.feeds !== "off") {
    const result = await runRows(rows, {
      feeds: true,
      worker: createWorkerClient(args.worker),
      onProgress: progress("feeds on"),
    });
    runs.feeds_on = { worker: args.worker, ...result, report: report(result.outcomes) };
  }

  if (runs.feeds_on) {
    const { report: r, unscored } = runs.feeds_on;
    console.log(formatReport(`Feeds on (${args.worker})`, r, unscored.length), "\n");
  }
  if (runs.feeds_off) {
    const { report: r, unscored } = runs.feeds_off;
    console.log(formatReport('Feeds off: the "new pages" number', r, unscored.length), "\n");
  }

  if (args.out) {
    const outPath = resolve(base, args.out);
    const json = {
      testset: basename(testsetPath),
      rows: rows.length,
      version: EVAL_VERSION,
      evaluatedAt: new Date().toISOString(),
      runs,
    };
    writeFileSync(outPath, `${JSON.stringify(json, null, 2)}\n`);
    console.log(`Wrote ${outPath} (row ids only, no URLs)`);
  }
  return 0;
}
