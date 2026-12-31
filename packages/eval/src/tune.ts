// Weight tuning (STY-FR-23, TC-14). Tries other values of scoring.json on rows whose check
// results were collected once, and picks the set that catches the most phishing while keeping
// false alarms inside the targets (NFR-03: at most 5% benign Suspicious or worse, at most 1%
// Dangerous). Run it on validation rows only, never on the final test answers (doc 08).
import type { CheckResult } from "@sentry-ext/contracts";
import { scoreResults, type ScoringConfig } from "@sentry-ext/core";
import type { Label } from "./testset";

/** One row: its label and the check results gathered once (ids only, never the URL). */
export interface TuneRow {
  id: string;
  label: Label;
  results: CheckResult[];
}

export interface Targets {
  maxFalseAlarm: number;
  maxFalseDangerous: number;
  /** NFR-04: feeds off, at least 60% of phishing flagged. Without a floor, "no false alarms" is easy: flag nothing. */
  minDetection: number;
}

export const TARGETS: Targets = { maxFalseAlarm: 0.05, maxFalseDangerous: 0.01, minDetection: 0.6 };

/** Checks that give one fixed number of points whenever they fire. */
const FIXED = {
  lookalike: "lookalike",
  homograph: "homograph",
  brand_misuse: "brand_misuse",
} as const;

/**
 * Re-prices a result under another config. The on-device checks keep which rule fired in the
 * result, so their points can be recomputed without running them again. Other checks
 * (feeds, Safe Browsing, ML) keep the points they reported.
 */
export function reprice(r: CheckResult, config: ScoringConfig): CheckResult {
  if (r.signal === "ok" || r.signal === "error" || r.signal === "skipped") return r;
  if (r.check in FIXED) {
    const key = r.check as keyof typeof FIXED;
    return { ...r, points: config.checks[key] };
  }
  if (r.check === "red_flags") {
    const flags = (r.evidence as { flags?: { id: string }[] } | undefined)?.flags ?? [];
    const w = config.red_flags as Record<string, number>;
    const sum = flags.reduce((total, f) => total + (w[f.id] ?? 0), 0);
    return { ...r, points: Math.min(100, sum) };
  }
  return r;
}

export interface Rates {
  detection: number;
  falseAlarm: number;
  falseDangerous: number;
}

/** Detection and false alarm rates of a config over the rows. */
export function evaluateConfig(rows: readonly TuneRow[], config: ScoringConfig): Rates {
  let phish = 0;
  let caught = 0;
  let benign = 0;
  let alarms = 0;
  let dangerous = 0;
  for (const row of rows) {
    const { verdict } = scoreResults(
      row.results.map((r) => reprice(r, config)),
      config,
    );
    if (row.label === "phish") {
      phish++;
      if (verdict !== "likely_safe") caught++;
    } else {
      benign++;
      if (verdict !== "likely_safe") alarms++;
      if (verdict === "dangerous") dangerous++;
    }
  }
  return {
    detection: phish ? caught / phish : 0,
    falseAlarm: benign ? alarms / benign : 0,
    falseDangerous: benign ? dangerous / benign : 0,
  };
}

/** Guard: a lookalike or disguised-letters hit alone must stay Dangerous, whatever the tuning says. */
export function keepsLoneHitsDangerous(config: ScoringConfig): boolean {
  return (
    config.checks.lookalike >= config.thresholds.dangerous &&
    config.checks.homograph >= config.thresholds.dangerous
  );
}

export function meetsTargets(rates: Rates, targets: Targets = TARGETS): boolean {
  return (
    rates.detection >= targets.minDetection &&
    rates.falseAlarm <= targets.maxFalseAlarm &&
    rates.falseDangerous <= targets.maxFalseDangerous
  );
}

/** Values to try per knob. The grid is small on purpose: few knobs, so little to overfit. */
export interface Grid {
  suspicious: number[];
  dangerous: number[];
  /** Multipliers applied to every red_flags weight and every fixed check weight. */
  checkScale: number[];
}

/** Thresholds stay at the documented 35 and 70 (doc 02 section 6, TC-09); only weights move. */
export const DEFAULT_GRID: Grid = {
  suspicious: [35],
  dangerous: [70],
  checkScale: [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2],
};

export function withKnobs(
  base: ScoringConfig,
  suspicious: number,
  dangerous: number,
  scale: number,
): ScoringConfig {
  const scaled = <T extends Record<string, number>>(o: T) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * scale)])) as T;
  return {
    ...base,
    thresholds: { suspicious, dangerous },
    // lookalike and homograph stay as they are: a lone hit must stay Dangerous (see keepsLoneHitsDangerous).
    checks: { ...base.checks, brand_misuse: Math.round(base.checks.brand_misuse * scale) },
    red_flags: scaled(base.red_flags),
  };
}

export interface Candidate {
  config: ScoringConfig;
  rates: Rates;
  ok: boolean;
}

/** Tries every combination. Best = inside the targets with the highest detection (ties: fewer false alarms). */
export function tune(
  rows: readonly TuneRow[],
  base: ScoringConfig,
  grid: Grid = DEFAULT_GRID,
  targets: Targets = TARGETS,
): { best: Candidate | null; tried: Candidate[] } {
  const tried: Candidate[] = [];
  for (const s of grid.suspicious)
    for (const d of grid.dangerous) {
      if (d <= s) continue;
      for (const k of grid.checkScale) {
        const config = withKnobs(base, s, d, k);
        const rates = evaluateConfig(rows, config);
        tried.push({
          config,
          rates,
          ok: meetsTargets(rates, targets) && keepsLoneHitsDangerous(config),
        });
      }
    }
  const best =
    tried
      .filter((c) => c.ok)
      .sort(
        (a, b) => b.rates.detection - a.rates.detection || a.rates.falseAlarm - b.rates.falseAlarm,
      )[0] ?? null;
  return { best, tried };
}
