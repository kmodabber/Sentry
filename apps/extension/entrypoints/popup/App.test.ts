import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckId, CheckResult, Signal, Verdict } from "@sentry-ext/contracts";
import App, { loadState, Popup, showsNoCheckIsPerfect } from "./App";

describe("showsNoCheckIsPerfect", () => {
  it("shows the note for a likely-safe verdict", () => {
    expect(showsNoCheckIsPerfect("likely_safe")).toBe(true);
  });

  it("hides the note for a suspicious verdict", () => {
    expect(showsNoCheckIsPerfect("suspicious")).toBe(false);
  });

  it("hides the note for a dangerous verdict", () => {
    expect(showsNoCheckIsPerfect("dangerous")).toBe(false);
  });
});

const ALL_CHECKS: CheckId[] = [
  "red_flags",
  "safebrowsing",
  "openphish",
  "lookalike",
  "homograph",
  "brand_misuse",
  "known_site",
];

/** A verdict the way the pipeline builds one; checks not named in `signals` are "ok". */
function makeVerdict(
  signals: Record<string, Signal> = {},
  overrides: Partial<Verdict> = {},
): Verdict {
  const ids = [...new Set([...ALL_CHECKS, ...Object.keys(signals)])] as CheckId[];
  const checks = ids.map((check): CheckResult => ({
    check,
    signal: signals[check] ?? "ok",
    points: 0,
    reason: null,
    ms: 1,
  }));
  const missing = checks
    .filter((c) => c.signal === "error" || c.signal === "skipped")
    .map((c) => c.check);
  return {
    url: "https://example.com/",
    host: "example.com",
    registrableDomain: "example.com",
    score: 0,
    verdict: "likely_safe",
    reasons: [],
    partial: missing.length > 0,
    missing,
    checks,
    checkedAt: "2026-12-02T00:00:00.000Z",
    version: "0.0.1/test",
    ...overrides,
  };
}

const render = (verdict: Verdict) =>
  renderToStaticMarkup(createElement(Popup, { state: { kind: "done", verdict } })).replaceAll(
    "&#x27;",
    "'",
  );

const WARNING_BOX = 'class="partial-warning"';

describe("loading state", () => {
  it("renders first, announced to screen readers", () => {
    const html = renderToStaticMarkup(createElement(App));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Checking this page…");
  });
});

describe("partial verdict (STY-FR-33, TC-02)", () => {
  it("names one network check that failed", () => {
    expect(render(makeVerdict({ safebrowsing: "error" }))).toContain(
      "Google Safe Browsing couldn't be reached, so this result doesn't include it.",
    );
  });

  it("names both network checks, and says only PhishClaw's own checks were used", () => {
    expect(render(makeVerdict({ safebrowsing: "error", openphish: "error" }))).toContain(
      "Google Safe Browsing and the OpenPhish phishing list couldn't be reached, so this result only uses PhishClaw's own checks.",
    );
  });

  it("names three or more checks", () => {
    expect(
      render(makeVerdict({ lookalike: "error", homograph: "error", known_site: "error" })),
    ).toContain(
      "the lookalike check, the disguised letters check and the known sites check didn't finish, so this result doesn't include them.",
    );
  });

  it("gives network and local failures a sentence each", () => {
    expect(render(makeVerdict({ openphish: "error", lookalike: "error" }))).toContain(
      "the OpenPhish phishing list couldn't be reached, so this result doesn't include it. The lookalike check didn't finish, so this result doesn't include it.",
    );
  });

  it("puts the warning above the domain on a likely-safe verdict, with No check is perfect", () => {
    const html = render(makeVerdict({ safebrowsing: "error" }));
    expect(html).toContain("verdict-likely_safe");
    expect(html).toContain("Incomplete result:");
    expect(html.indexOf(WARNING_BOX)).toBeGreaterThan(html.indexOf("</h1>"));
    expect(html.indexOf(WARNING_BOX)).toBeLessThan(html.indexOf('class="domain"'));
    expect(html).toContain("The checks that ran didn't find warning signs on this page.");
    expect(html).toContain("No check is perfect.");
  });

  it("also warns on a dangerous verdict", () => {
    const html = render(makeVerdict({ safebrowsing: "error" }, { verdict: "dangerous" }));
    expect(html).toContain(WARNING_BOX);
    expect(html).not.toContain("No check is perfect.");
  });

  it("a skipped check alone gives a quiet note, not a warning", () => {
    const html = render(makeVerdict({ safebrowsing: "skipped" }, { url: "chrome://extensions/" }));
    expect(html).not.toContain(WARNING_BOX);
    expect(html).not.toContain("couldn't be reached");
    expect(html).toContain("Google Safe Browsing doesn't apply to this kind of page.");
  });

  it("a feed that failed on a page that isn't a web page doesn't warn", () => {
    const html = render(
      makeVerdict({ safebrowsing: "skipped", openphish: "error" }, { url: "chrome://extensions/" }),
    );
    expect(html).not.toContain(WARNING_BOX);
    expect(html).toContain(
      "Google Safe Browsing and the OpenPhish phishing list don't apply to this kind of page.",
    );
  });

  it("a local check that failed still warns on a page that isn't a web page", () => {
    const html = render(makeVerdict({ lookalike: "error" }, { url: "chrome://extensions/" }));
    expect(html).toContain("the lookalike check didn't finish");
  });

  it("shows no warning when every check ran", () => {
    const html = render(makeVerdict());
    expect(html).not.toContain(WARNING_BOX);
    expect(html).not.toContain("partial-skipped");
    expect(html).toContain("We didn't find warning signs on this page.");
  });

  it("gives an unknown check a fallback name", () => {
    expect(render(makeVerdict({ brand_new_check: "error" }))).toContain(
      "another check didn't finish, so this result doesn't include it.",
    );
  });

  it("warns about a missing check that has no result", () => {
    const v = makeVerdict({}, { partial: true, missing: ["lookalike"], checks: [] });
    expect(render(v)).toContain("the lookalike check didn't finish");
  });
});

describe("loadState", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function stubBrowser(
    sendMessage: () => Promise<unknown>,
    tabs: unknown[] = [{ url: "https://example.com/" }],
  ) {
    vi.stubGlobal("browser", {
      tabs: { query: async () => tabs },
      runtime: { sendMessage },
    });
  }

  const FAILED = {
    kind: "error",
    message: "Something went wrong, so this page wasn't checked. Close this and try again.",
  };

  it("returns the verdict", async () => {
    const verdict = makeVerdict();
    stubBrowser(async () => verdict);
    expect(await loadState()).toEqual({ kind: "done", verdict });
  });

  it("shows the background's own error", async () => {
    stubBrowser(async () => ({ error: "PhishClaw can't check this kind of page." }));
    expect(await loadState()).toEqual({
      kind: "error",
      message: "PhishClaw can't check this kind of page.",
    });
  });

  it("is an error when sendMessage throws", async () => {
    stubBrowser(async () => {
      throw new Error("Could not establish connection.");
    });
    expect(await loadState()).toEqual(FAILED);
  });

  it("is an error when sendMessage returns undefined", async () => {
    stubBrowser(async () => undefined);
    expect(await loadState()).toEqual(FAILED);
  });

  it("is an error when the tab lookup throws", async () => {
    vi.stubGlobal("browser", {
      tabs: {
        query: async () => {
          throw new Error("no tabs");
        },
      },
    });
    expect(await loadState()).toEqual(FAILED);
  });

  it("is an error when the tab has no address", async () => {
    stubBrowser(async () => makeVerdict(), [{}]);
    expect(await loadState()).toEqual({
      kind: "error",
      message: "PhishClaw can't read this page's address.",
    });
  });

  it("is an error after 10 seconds without an answer", async () => {
    vi.useFakeTimers();
    stubBrowser(() => new Promise(() => {}));
    const state = loadState();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await state).toEqual({
      kind: "error",
      message: "This is taking too long, so this page wasn't checked. Close this and try again.",
    });
  });
});
