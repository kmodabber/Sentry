// STY-118: false alarms in the lookalike (STY-68) and brand-in-the-wrong-place (STY-70)
// checks, and the phishing shapes that must stay flagged. Every URL here is made up or a real
// public site, and is only ever parsed as text, never opened.
import { describe, expect, it } from "vitest";
import type { CheckResult } from "@sentry-ext/contracts";
import {
  createBrandMisuseCheck,
  createDisguisedCharactersCheck,
  createLookalikeCheck,
  redFlagsCheck,
  scoreResults,
} from "../src";

const CHECKS = [
  createLookalikeCheck(),
  createDisguisedCharactersCheck(),
  createBrandMisuseCheck(),
  redFlagsCheck,
];

/** Runs the on-device checks and scores them, the same way the extension does. */
async function verdictFor(url: string) {
  const results: CheckResult[] = await Promise.all(CHECKS.map((c) => c.check(url, {})));
  return scoreResults(results);
}

// Real sites from the ticket. Country sites of a brand are real domains of that brand or on
// the known-sites list; the rest are on the known-sites list.
const REAL_SITES = [
  "https://google.ca/",
  "https://www.paypal.ca/",
  "https://www.microsoft.ca/",
  "https://amazon.de/",
  "https://apple.co/",
  "https://www.bbc.com/",
  "https://www.nhl.com/",
  "https://www.rbc.ca/",
  "https://www.nbc.com/",
  "https://en.wikipedia.org/wiki/PayPal",
  "https://github.com/microsoft/vscode",
  "https://www.reddit.com/r/apple",
];

// Phishing shapes from the STY-118 review (Mo): all flagged on main before this change, and
// all must stay flagged. The verdict is what main gave, so none of them may get safer.
const STILL_FLAGGED: [url: string, verdict: "suspicious" | "dangerous"][] = [
  ["https://paypal.cm/signin", "dangerous"], // typo of .com
  ["https://paypal.om/signin", "dangerous"], // typo of .com
  ["https://rbc.cm/", "dangerous"],
  ["https://microsoft.co/", "dangerous"],
  ["https://paypal.com.co/signin", "suspicious"],
  ["https://interac.online/etransfer", "suspicious"],
  ["https://interac.app/deposit", "suspicious"],
  ["https://canadapost.info/track", "suspicious"],
  ["https://paypal.support/", "suspicious"],
  ["https://amazon.net/login", "suspicious"],
  ["https://google.net/", "suspicious"],
  // The path still counts on a site nobody has heard of (STY-FR-17: "subdomain or path").
  ["https://smallshop-demo-123.net/paypal/login", "suspicious"],
  ["https://smallshop-demo-123.net/interac/etransfer", "suspicious"],
];

describe("real sites are Likely safe, with no reasons (STY-118)", () => {
  it.each(REAL_SITES)("%s", async (url) => {
    const { verdict, score, reasons } = await verdictFor(url);
    expect({ verdict, score, reasons }).toEqual({ verdict: "likely_safe", score: 0, reasons: [] });
  });
});

describe("phishing shapes stay flagged (STY-118 review)", () => {
  it.each(STILL_FLAGGED)("%s is %s", async (url, expected) => {
    const { verdict } = await verdictFor(url);
    expect(verdict).toBe(expected);
  });
});

describe("a real site is skipped, a lookalike of it is not", () => {
  it("skips paypal.ca and google.ca, but still flags a typo of paypal.ca", async () => {
    const lookalike = createLookalikeCheck();
    expect((await lookalike.check("https://paypal.ca/", {})).signal).toBe("ok");
    expect((await lookalike.check("https://google.ca/", {})).signal).toBe("ok");
    const typo = await lookalike.check("https://paypa1.ca/", {});
    expect(typo.signal).toBe("danger");
    expect(typo.evidence).toEqual({ brand: "paypal.ca", edits: 1 });
  });
});
