import { describe, expect, it } from "vitest";
import type { Check, CheckResult } from "@sentry-ext/contracts";
import {
  createBrandMisuseCheck,
  createDisguisedCharactersCheck,
  createLookalikeCheck,
  findKnownSite,
  KNOWN_SITE_REASON,
  knownSiteCheck,
  redFlagsCheck,
  runPipeline,
  scoreResults,
} from "../src";
import { HOSTING_PLATFORMS, KNOWN_SITES, SHORTENERS } from "../src/lists";
import scoring from "../src/scoring.json";
import knownBadRaw from "../../../fixtures/urls/known_bad.csv?raw";
import knownGoodRaw from "../../../fixtures/urls/known_good.csv?raw";

const fixtureUrls = (raw: string) =>
  raw
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split(",")[0] as string);

/** Every on-device check; Safe Browsing is replaced per test since it needs the Worker. */
const LOCAL_CHECKS: Check[] = [
  redFlagsCheck,
  createLookalikeCheck(),
  createDisguisedCharactersCheck(),
  createBrandMisuseCheck(),
  knownSiteCheck,
];

function feed(listed: boolean): Check {
  return {
    id: "safebrowsing",
    timeoutMs: 500,
    check: async () => ({
      check: "safebrowsing",
      signal: listed ? "danger" : "ok",
      points: listed ? 100 : 0,
      feedHit: listed,
      reason: listed ? "Google Safe Browsing lists this page as dangerous." : null,
      source: "google",
      ms: 0,
    }),
  };
}

const run = (url: string, listed = false) =>
  runPipeline({ url, checks: [...LOCAL_CHECKS, feed(listed)], version: "test/none" });

function result(over: Partial<CheckResult>): CheckResult {
  return { check: "red_flags", signal: "warn", points: 0, reason: "test", ms: 0, ...over };
}
const known = result({
  check: "known_site",
  signal: "ok",
  reason: KNOWN_SITE_REASON,
  evidence: { known: true, domain: "google.com" },
});

describe("known-sites list (STY-FR-19)", () => {
  it("bundles the Tranco top 10,000 minus excluded domains", () => {
    expect(KNOWN_SITES.size).toBeGreaterThan(9_900);
    expect(KNOWN_SITES.size).toBeLessThanOrEqual(10_000);
    expect(KNOWN_SITES.has("google.com")).toBe(true);
  });

  it("contains no free-hosting platform or shortener", () => {
    for (const entry of [...HOSTING_PLATFORMS, ...SHORTENERS]) {
      expect(KNOWN_SITES.has(entry), entry).toBe(false);
    }
  });

  it.each(["amazonaws.com", "workers.dev", "herokuapp.com", "r2.dev", "azurewebsites.net"])(
    "leaves out user-content host %s",
    (domain) => expect(KNOWN_SITES.has(domain)).toBe(false),
  );
});

describe("findKnownSite (TC-08)", () => {
  it.each([
    ["https://www.google.com/", "google.com"],
    ["https://accounts.google.com/signin", "google.com"],
    ["https://WWW.Wikipedia.ORG/wiki/Phishing", "wikipedia.org"],
  ])("%s is known as %s", (url, domain) => {
    expect(findKnownSite(url)).toBe(domain);
  });

  it.each([
    ["a hosting platform under a known domain", "https://sites.google.com/view/paypal-login"],
    ["a free-hosting subdomain", "https://paypal-login.github.io/"],
    ["a user-content host", "https://evil.s3.amazonaws.com/login.html"],
    ["a shortener", "https://bit.ly/3abcde"],
    ["a lookalike of a known site", "https://g00gle.com/"],
    ["a known name inside another domain", "https://google.com.secure-login.xyz/"],
    ["an IP address", "http://142.250.80.46/"],
    ["an unknown domain", "https://example-unknown-shop-12345.com/"],
  ])("%s is not known", (_, url) => {
    expect(findKnownSite(url)).toBeNull();
  });
});

describe("knownSiteCheck", () => {
  it("gives the well-known reason and no points on a known site", async () => {
    const r = await knownSiteCheck.check("https://www.google.com/", {});
    expect(r).toMatchObject({ signal: "ok", points: 0, reason: KNOWN_SITE_REASON });
    expect(r.evidence).toEqual({ known: true, domain: "google.com" });
    expect(KNOWN_SITE_REASON.toLowerCase()).toContain("well-known site");
  });

  it("gives no reason elsewhere, and never counts as missing", async () => {
    const r = await knownSiteCheck.check("https://example-unknown-shop-12345.com/", {});
    expect(r).toMatchObject({ signal: "ok", points: 0, reason: null, evidence: { known: false } });
  });
});

describe("scoreResults known-sites cap (TC-08)", () => {
  it("keeps the cap below the suspicious threshold, so a capped score is always likely_safe", () => {
    expect(scoring.knownSite.capScore).toBeLessThan(scoring.thresholds.suspicious);
  });

  it("caps a would-be dangerous score at knownSite.capScore (15, STY-FR-22), so likely_safe", () => {
    const out = scoreResults([result({ points: 90 }), known]);
    expect(out.verdict).toBe("likely_safe");
    expect(out.score).toBe(scoring.knownSite.capScore);
  });

  it("leaves a low score as it is", () => {
    expect(scoreResults([result({ points: 10 }), known]).score).toBe(10);
  });

  it("puts the well-known reason first, even past maxReasons warnings", () => {
    const warnings = Array.from({ length: scoring.maxReasons + 1 }, (_, i) =>
      result({ points: 10 + i, reason: `warn ${i}` }),
    );
    const { reasons } = scoreResults([...warnings, known]);
    expect(reasons[0]).toEqual({ text: KNOWN_SITE_REASON, check: "known_site" });
    expect(reasons).toHaveLength(scoring.maxReasons);
  });

  it("does not cap when a feed lists the URL, and drops the well-known reason", () => {
    const out = scoreResults([result({ check: "safebrowsing", feedHit: true }), known]);
    expect(out.verdict).toBe("dangerous");
    expect(out.score).toBe(100);
    expect(out.reasons.map((r) => r.check)).not.toContain("known_site");
  });

  it("does not cap when the known_site check failed", () => {
    const failed = result({ check: "known_site", signal: "error", reason: null });
    expect(scoreResults([result({ points: 90 }), failed]).verdict).toBe("dangerous");
  });
});

describe("pipeline with every on-device check (TC-08)", () => {
  it("a known site that trips other checks is still likely safe, for the well-known reason", async () => {
    // A thread about a PayPal scam: a brand keyword in the path plus an @ is dangerous anywhere
    // else, which is exactly the false alarm the cap is for.
    const url = "https://www.reddit.com/r/paypal/comments/abc123/user@example/is-this-a-scam";
    const elsewhere = await run(url.replace("www.reddit.com", "www.reddit-threads-xyz.com"));
    expect(elsewhere.verdict).toBe("dangerous");

    const v = await run(url);
    expect(v.verdict).toBe("likely_safe");
    expect(v.reasons[0]).toEqual({ text: KNOWN_SITE_REASON, check: "known_site" });
  });

  it("a known site listed by a feed is dangerous", async () => {
    const v = await run("https://www.google.com/", true);
    expect(v.verdict).toBe("dangerous");
  });

  it.each(fixtureUrls(knownGoodRaw))("known_good %s is likely safe", async (url) => {
    expect((await run(url)).verdict).toBe("likely_safe");
  });

  it.each(fixtureUrls(knownBadRaw))("known_bad %s is not a known site", (url) => {
    expect(findKnownSite(url)).toBeNull();
  });
});
