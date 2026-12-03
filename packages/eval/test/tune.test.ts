// Made-up rows only: no real URL, no test-set data.
import { describe, expect, it } from "vitest";
import type { CheckResult } from "@sentry-ext/contracts";
import { scoringConfig } from "@sentry-ext/core";
import { evaluateConfig, meetsTargets, reprice, tune, withKnobs, type TuneRow } from "../src/tune";

const res = (
  check: CheckResult["check"],
  signal: CheckResult["signal"],
  points: number,
  evidence?: unknown,
): CheckResult =>
  ({
    check,
    signal,
    points,
    feedHit: false,
    reason: signal === "ok" ? null : "r",
    evidence,
    ms: 1,
  }) as CheckResult;

const rows: TuneRow[] = [
  { id: "p1", label: "phish", results: [res("lookalike", "danger", 80)] },
  { id: "p2", label: "phish", results: [res("brand_misuse", "warn", 50)] },
  {
    id: "p3",
    label: "phish",
    results: [res("red_flags", "warn", 15, { flags: [{ id: "abused_tld" }] })],
  },
  { id: "b1", label: "benign", results: [res("lookalike", "ok", 0)] },
  {
    id: "b2",
    label: "benign",
    results: [res("red_flags", "warn", 5, { flags: [{ id: "long_url" }] })],
  },
];

describe("tuning (STY-76)", () => {
  it("reprice recomputes points from the config", () => {
    const cfg = withKnobs(scoringConfig, 35, 70, 1);
    expect(reprice(res("lookalike", "danger", 1), cfg).points).toBe(cfg.checks.lookalike);
    expect(
      reprice(res("red_flags", "warn", 0, { flags: [{ id: "ip_host" }, { id: "at_symbol" }] }), cfg)
        .points,
    ).toBe(65);
    expect(reprice(res("lookalike", "ok", 0), cfg).points).toBe(0);
  });

  it("evaluates detection and false alarms", () => {
    const rates = evaluateConfig(rows, scoringConfig);
    expect(rates.detection).toBeCloseTo(2 / 3);
    expect(rates.falseAlarm).toBe(0);
  });

  it("picks a config inside the targets with the best detection", () => {
    const { best, tried } = tune(rows, scoringConfig);
    expect(tried.length).toBeGreaterThan(0);
    expect(best).not.toBeNull();
    expect(meetsTargets(best!.rates)).toBe(true);
    expect(best!.rates.detection).toBeGreaterThanOrEqual(2 / 3);
  });

  it("returns no best when nothing meets the targets", () => {
    const allBenignFlagged: TuneRow[] = [
      { id: "b", label: "benign", results: [res("lookalike", "danger", 80)] },
    ];
    expect(tune(allBenignFlagged, scoringConfig).best).toBeNull();
  });
});

describe("hold-out split", () => {
  it("is fixed per id and holds out about one row in N", async () => {
    const { isHoldout } = await import("../src/tune-cli");
    const ids = Array.from({ length: 300 }, (_, i) => `v1-${String(i).padStart(4, "0")}`);
    const held = ids.filter((id) => isHoldout(id, 3));
    expect(held).toEqual(ids.filter((id) => isHoldout(id, 3)));
    expect(held.length).toBeGreaterThan(60);
    expect(held.length).toBeLessThan(140);
  });
});
