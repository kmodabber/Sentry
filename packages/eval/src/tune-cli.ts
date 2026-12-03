/**
 * Weight tuning (STY-FR-23, TC-14), feeds off (the on-device checks the weights actually
 * decide). Usage: pnpm tune <testset.csv> [--holdout N]
 *
 * Rows are split by a fixed hash of their id: the tuning part picks the weights, the hold-out
 * part (default 1 row in 3) only reports how the pick does on rows it never saw. Nothing printed
 * contains a URL (doc 09): rows are named by id, if at all.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createChecks, runPipeline, scoringConfig } from "@sentry-ext/core";
import { evaluateConfig, tune, type Rates, type TuneRow } from "./tune";
import { parseTestSet } from "./testset";

/** A fixed, platform-independent split: the same row always lands on the same side. */
export function isHoldout(id: string, oneIn: number): boolean {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % oneIn === 0;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const show = (r: Rates) =>
  `detection ${pct(r.detection)}, false alarms ${pct(r.falseAlarm)}, Dangerous false alarms ${pct(r.falseDangerous)}`;

export async function main(argv: readonly string[]): Promise<number> {
  const file = argv.find((a) => !a.startsWith("--"));
  const i = argv.indexOf("--holdout");
  const oneIn = i >= 0 ? Number(argv[i + 1]) : 3;
  if (!file || !Number.isInteger(oneIn) || oneIn < 2) {
    console.error("Usage: pnpm tune <testset.csv> [--holdout N]");
    return 2;
  }
  const rows = parseTestSet(
    readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), file), "utf8"),
  );
  const checks = createChecks({ feeds: false });
  const collected: (TuneRow & { holdout: boolean })[] = [];
  for (const row of rows) {
    try {
      const v = await runPipeline({ url: row.url, checks, version: "tune/none" });
      collected.push({
        id: row.id,
        label: row.label,
        results: v.checks,
        holdout: isHoldout(row.id, oneIn),
      });
    } catch {
      // a URL the extension could not check either
    }
  }
  const fit = collected.filter((r) => !r.holdout);
  const held = collected.filter((r) => r.holdout);
  console.log(`${collected.length} rows: ${fit.length} to tune on, ${held.length} held out\n`);
  console.log(`Current weights, tuning rows : ${show(evaluateConfig(fit, scoringConfig))}`);
  console.log(`Current weights, held-out    : ${show(evaluateConfig(held, scoringConfig))}\n`);
  const { best, tried } = tune(fit, scoringConfig);
  const ok = tried.filter((c) => c.ok).length;
  console.log(`Tried ${tried.length} settings, ${ok} meet the targets.`);
  if (!best) {
    console.log(
      "None meets the targets (60% detection, 5% false alarms, 1% Dangerous): the weights stay as they are.",
    );
    return 0;
  }
  const { thresholds, checks: cw, red_flags } = best.config;
  console.log(`Best, tuning rows : ${show(best.rates)}`);
  console.log(`Best, held-out    : ${show(evaluateConfig(held, best.config))}`);
  console.log(`Settings: ${JSON.stringify({ thresholds, checks: cw, red_flags })}`);
  return 0;
}
