import { describe, expect, it } from "vitest";
import type { CheckResult } from "@sentry-ext/contracts";
import { scoreResults } from "../src";
import resultSets from "../../../fixtures/scorer/c1_result_sets.json";

function result(points: number, over: Partial<CheckResult> = {}): CheckResult {
  return { check: "red_flags", signal: "warn", points, reason: "test", ms: 1, ...over };
}

describe("scoreResults thresholds (STY-67: suspicious moved from 40 to 35)", () => {
  it("is likely_safe just under the suspicious threshold", () => {
    const { verdict, score } = scoreResults([result(34)]);
    expect(score).toBe(34);
    expect(verdict).toBe("likely_safe");
  });

  it("is suspicious at the threshold", () => {
    const { verdict, score } = scoreResults([result(35)]);
    expect(score).toBe(35);
    expect(verdict).toBe("suspicious");
  });

  it("is dangerous at the dangerous threshold", () => {
    const { verdict } = scoreResults([result(70)]);
    expect(verdict).toBe("dangerous");
  });

  it("is dangerous on any feed hit, regardless of points", () => {
    const { verdict, score } = scoreResults([result(0, { feedHit: true })]);
    expect(verdict).toBe("dangerous");
    expect(score).toBe(100);
  });
});

// TC-09 (doc 08): saved sets of C1 results with the expected verdict and score.
describe("scoreResults on saved C1 result sets (TC-09, STY-FR-22)", () => {
  it.each(resultSets)("$name", ({ results, expected }) => {
    const checks = results.map((r) => ({ ms: 1, ...r }) as CheckResult);
    const { verdict, score } = scoreResults(checks);
    expect({ verdict, score }).toEqual(expected);
  });

  it("makes every set with a feed hit dangerous, at 90 or more", () => {
    const withFeedHit = resultSets.filter((s) => s.results.some((r) => "feedHit" in r));
    expect(withFeedHit.length).toBeGreaterThan(0);
    for (const set of withFeedHit) {
      const { verdict, score } = scoreResults(
        set.results.map((r) => ({ ms: 1, ...r }) as CheckResult),
      );
      expect(verdict, set.name).toBe("dangerous");
      expect(score, set.name).toBeGreaterThanOrEqual(90);
    }
  });
});

describe("scoreResults rules (doc 02 section 6)", () => {
  it("caps what ML adds at 35, so ML alone is never dangerous", () => {
    for (const points of [35, 36, 70, 100]) {
      const { verdict, score } = scoreResults([result(points, { check: "ml" })]);
      expect(score).toBe(35);
      expect(verdict).toBe("suspicious");
    }
  });

  it("does not cap other checks the way it caps ML", () => {
    expect(scoreResults([result(80, { check: "lookalike" })]).score).toBe(80);
  });

  it("caps a known site at 15, and never above what it scored on its own", () => {
    const known = result(0, { check: "known_site", signal: "info", reason: "well-known site" });
    expect(scoreResults([known, result(80)]).score).toBe(15);
    expect(scoreResults([known, result(8)]).score).toBe(8);
  });

  it("does not treat a known_site result with no reason as a known site", () => {
    const miss = result(0, { check: "known_site", signal: "ok", reason: null });
    expect(scoreResults([miss, result(80)]).score).toBe(80);
  });

  it("does not let a failed known_site check cap the score", () => {
    const failed = result(0, { check: "known_site", signal: "error", reason: null });
    expect(scoreResults([failed, result(80)]).score).toBe(80);
  });

  it("never lets a known site hide a feed hit", () => {
    const known = result(0, { check: "known_site", signal: "info", reason: "well-known site" });
    const feed = result(100, { check: "safebrowsing", signal: "danger", feedHit: true });
    expect(scoreResults([known, feed])).toMatchObject({ verdict: "dangerous", score: 100 });
  });

  it("ignores negative points", () => {
    expect(scoreResults([result(-50), result(20)]).score).toBe(20);
  });

  it("lists up to 4 reasons, and fewer only when fewer checks gave one", () => {
    const many = ["a", "b", "c", "d", "e"].map((text, i) =>
      result(10 - i, { check: "red_flags", reason: text }),
    );
    expect(scoreResults(many).reasons).toHaveLength(4);
    const two = [
      result(30, { reason: "first" }),
      result(20, { reason: "second" }),
      result(0, { reason: null }),
    ];
    expect(scoreResults(two).reasons.map((r) => r.text)).toEqual(["first", "second"]);
    expect(scoreResults([result(30, { reason: "only" })]).reasons).toHaveLength(1);
  });

  it("ranks reasons by the points they actually add, so a capped ML reason does not outrank a larger one", () => {
    const ml = result(100, { check: "ml", reason: "ml reason" });
    const flag = result(50, { check: "red_flags", reason: "flag reason" });
    expect(scoreResults([ml, flag]).reasons.map((r) => r.text)).toEqual([
      "flag reason",
      "ml reason",
    ]);
  });
});
