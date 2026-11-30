// Detection, false alarms and precision for a set of verdicts (STY-FR-40, TC-14).
import type { CheckId, VerdictLabel } from "@sentry-ext/contracts";
import type { Label, Slice } from "./testset";

/** What the evaluation keeps per row: its id, never its URL. */
export interface Outcome {
  id: string;
  label: Label;
  slice: Slice;
  verdict: VerdictLabel;
  score: number;
  /** A check failed or timed out, so the verdict was made without it. */
  partial: boolean;
  missing: CheckId[];
  /** Checks behind the reasons shown, most important first. */
  reasons: CheckId[];
}

export const VERDICTS: readonly VerdictLabel[] = ["likely_safe", "suspicious", "dangerous"];

/** A row counts as flagged when its verdict is at or above this level. */
export type FlagLevel = "suspicious" | "dangerous";

export interface Rates {
  phish: number;
  benign: number;
  /** Phishing rows flagged. */
  caught: number;
  /** Benign rows flagged. */
  falseAlarms: number;
  /** caught / phish, null when there is no phishing row. */
  detection: number | null;
  /** falseAlarms / benign, null when there is no benign row. */
  falseAlarmRate: number | null;
  /** caught / (caught + falseAlarms), null when nothing was flagged. */
  precision: number | null;
}

export interface VerdictRow {
  phish: number;
  benign: number;
  /** Share of rows given this verdict that are phishing (precision of that verdict). */
  phishShare: number | null;
}

export interface Metrics {
  rows: number;
  partial: number;
  byVerdict: Record<VerdictLabel, VerdictRow>;
  flagged: Record<FlagLevel, Rates>;
}

export interface Report extends Metrics {
  bySlice: Partial<Record<Slice, Metrics>>;
}

const ratio = (n: number, d: number): number | null => (d === 0 ? null : n / d);

function isFlagged(verdict: VerdictLabel, level: FlagLevel): boolean {
  return level === "suspicious" ? verdict !== "likely_safe" : verdict === "dangerous";
}

function rates(outcomes: readonly Outcome[], level: FlagLevel): Rates {
  const phish = outcomes.filter((o) => o.label === "phish");
  const benign = outcomes.filter((o) => o.label === "benign");
  const caught = phish.filter((o) => isFlagged(o.verdict, level)).length;
  const falseAlarms = benign.filter((o) => isFlagged(o.verdict, level)).length;
  return {
    phish: phish.length,
    benign: benign.length,
    caught,
    falseAlarms,
    detection: ratio(caught, phish.length),
    falseAlarmRate: ratio(falseAlarms, benign.length),
    precision: ratio(caught, caught + falseAlarms),
  };
}

export function metrics(outcomes: readonly Outcome[]): Metrics {
  const byVerdict = Object.fromEntries(
    VERDICTS.map((v) => {
      const given = outcomes.filter((o) => o.verdict === v);
      const phish = given.filter((o) => o.label === "phish").length;
      return [v, { phish, benign: given.length - phish, phishShare: ratio(phish, given.length) }];
    }),
  ) as Record<VerdictLabel, VerdictRow>;
  return {
    rows: outcomes.length,
    partial: outcomes.filter((o) => o.partial).length,
    byVerdict,
    flagged: { suspicious: rates(outcomes, "suspicious"), dangerous: rates(outcomes, "dangerous") },
  };
}

export function report(outcomes: readonly Outcome[]): Report {
  const slices = [...new Set(outcomes.map((o) => o.slice))].sort();
  return {
    ...metrics(outcomes),
    bySlice: Object.fromEntries(
      slices.map((s) => [s, metrics(outcomes.filter((o) => o.slice === s))]),
    ),
  };
}
