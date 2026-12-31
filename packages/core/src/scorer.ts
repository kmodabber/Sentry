import type { CheckResult, Reason, Signal, VerdictLabel } from "@sentry-ext/contracts";
import scoring from "./scoring.json";

/** The shape of scoring.json. The tuning script (STY-76) tries other values of it. */
export type ScoringConfig = typeof scoring;

const SIGNAL_ORDER: Record<Signal, number> = {
  danger: 0,
  warn: 1,
  info: 2,
  ok: 3,
  error: 4,
  skipped: 5,
};

/**
 * Points a result adds to the score. Failed checks add nothing (they show up in
 * Verdict.missing, never as a pass). The ML model adds at most scoring.ml.maxPoints, so it
 * never decides a verdict alone (doc 02 section 6, TC-09).
 */
function countedPoints(r: CheckResult, config: ScoringConfig = scoring): number {
  if (r.signal === "error" || r.signal === "skipped") return 0;
  const points = Math.max(0, r.points);
  return r.check === "ml" ? Math.min(points, config.ml.maxPoints) : points;
}

/**
 * A site the known-sites check recognised (STY-FR-19). That check reports a match as
 * signal "info" or "ok" with its reason ("This is a well-known site."), and no match as a
 * null reason, so a reason on a known_site result is what means "known".
 */
function isKnownSite(r: CheckResult): boolean {
  return (
    r.check === "known_site" && (r.signal === "info" || r.signal === "ok") && r.reason !== null
  );
}

/**
 * Combines C1 check results into a score, a verdict and the top reasons (STY-FR-22,
 * doc 02 section 6):
 *  1. A feed hit is Dangerous with score 100, whatever else the checks say.
 *  2. Otherwise add every check's points, capped at 100; ML adds at most 35.
 *  3. A known site with no feed hit is capped at 15 (Likely safe).
 *  4. Likely safe below 35, Suspicious from 35, Dangerous from 70 (thresholds in scoring.json).
 *  5. The reasons are the top 2 to 4: fewer only when fewer checks gave one.
 * The weights are frozen (STY-76): scoring-frozen.test.ts fails if scoring.json changes.
 */
export function scoreResults(
  results: CheckResult[],
  config: ScoringConfig = scoring,
): {
  verdict: VerdictLabel;
  score: number;
  reasons: Reason[];
} {
  const feedHit = results.some((r) => r.feedHit);
  // STY-FR-19: on a known site with no feed hit, "well-known site" is why the verdict is
  // Likely safe, so it leads even though it adds no points. Next to a feed hit it would only
  // confuse, so it is left out.
  const knownSite = feedHit ? undefined : results.find(isKnownSite);
  const reasons = results
    .filter((r) => r.reason !== null && r.signal !== "error" && r.signal !== "skipped")
    .filter((r) => !(feedHit && isKnownSite(r)))
    .sort(
      (a, b) =>
        Number(b === knownSite) - Number(a === knownSite) ||
        SIGNAL_ORDER[a.signal] - SIGNAL_ORDER[b.signal] ||
        countedPoints(b, config) - countedPoints(a, config),
    )
    .slice(0, config.maxReasons)
    .map((r): Reason => ({
      text: r.reason as string,
      check: r.check,
      ...(r.source && { source: r.source }),
    }));

  if (feedHit) {
    return { verdict: "dangerous", score: 100, reasons };
  }

  const sum = results.reduce((total, r) => total + countedPoints(r, config), 0);
  const capped = Math.min(100, Math.round(sum));
  const score = knownSite ? Math.min(capped, config.knownSite.capScore) : capped;
  const { suspicious, dangerous } = config.thresholds;
  const verdict: VerdictLabel =
    score >= dangerous ? "dangerous" : score >= suspicious ? "suspicious" : "likely_safe";
  return { verdict, score, reasons };
}
