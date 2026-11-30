import type { CheckResult, Reason, Signal, VerdictLabel } from "@sentry-ext/contracts";
import scoring from "./scoring.json";
import { isKnownSiteHit } from "./checks/known-site";

const SIGNAL_ORDER: Record<Signal, number> = {
  danger: 0,
  warn: 1,
  info: 2,
  ok: 3,
  error: 4,
  skipped: 5,
};

/**
 * Stand-in scorer: a feed hit means dangerous, otherwise a simple sum of points.
 * Brandon replaces this with the tuned scorer in Stage 3 (STY-FR-22, 23).
 */
export function scoreResults(results: CheckResult[]): {
  verdict: VerdictLabel;
  score: number;
  reasons: Reason[];
} {
  const feedHit = results.some((r) => r.feedHit);
  // A feed hit overrides the known-sites cap: a listed page on a popular domain is still listed.
  const knownSite = feedHit ? undefined : results.find(isKnownSiteHit);
  const reasons = results
    .filter((r) => r.reason !== null && r.signal !== "error" && r.signal !== "skipped")
    // "Well-known site" next to a feed's "dangerous" would only confuse.
    .filter((r) => !(feedHit && isKnownSiteHit(r)))
    // On a known site, "well-known site" is why the verdict is what it is, so it leads.
    .sort(
      (a, b) =>
        Number(b === knownSite) - Number(a === knownSite) ||
        SIGNAL_ORDER[a.signal] - SIGNAL_ORDER[b.signal] ||
        b.points - a.points,
    )
    .slice(0, scoring.maxReasons)
    .map((r): Reason => ({
      text: r.reason as string,
      check: r.check,
      ...(r.source && { source: r.source }),
    }));

  if (feedHit) {
    return { verdict: "dangerous", score: 100, reasons };
  }

  // Failed checks add nothing, but they show up in Verdict.missing, never as a pass.
  const sum = results
    .filter((r) => r.signal !== "error" && r.signal !== "skipped")
    .reduce((total, r) => total + r.points, 0);
  const { suspicious, dangerous } = scoring.thresholds;
  // Known-sites cap (STY-FR-19, TC-08; 15 per STY-FR-22): a well-known site with no feed hit
  // scores at most knownSiteCap, which is below the suspicious threshold, so it is likely_safe.
  const score = Math.min(knownSite ? scoring.knownSiteCap : 100, Math.round(sum));
  const verdict: VerdictLabel =
    score >= dangerous ? "dangerous" : score >= suspicious ? "suspicious" : "likely_safe";
  return { verdict, score, reasons };
}
