// Known-sites check (STY-FR-19, TC-08).
//
// A page whose registrable domain is in the bundled known-sites list (Tranco top 10,000 minus
// free-hosting, shortener and user-content domains, see lists/known_sites.txt) is reported as
// "well-known site". It adds no points; the scorer reads it and caps the verdict at likely_safe
// unless a feed (Safe Browsing, OpenPhish, URLhaus) has listed the URL.
//
// Matched on ParsedUrl.domain, so accounts.google.com counts as google.com, but a hostname on a
// hosting platform never counts, even under a known domain (sites.google.com/view/paypal-login).
// IP addresses and unknown suffixes have no domain and are never known.
import type { Check, CheckResult } from "@sentry-ext/contracts";
import { parseUrl } from "@sentry-ext/url-parser";
import { HOSTING_PLATFORMS, KNOWN_SITES } from "../lists";

export const KNOWN_SITE_REASON = "This is a well-known site.";

/** The known registrable domain `url` is on, or null. */
export function findKnownSite(url: string): string | null {
  const { domain, hostname } = parseUrl(url);
  if (!domain || !KNOWN_SITES.has(domain.toLowerCase())) return null;
  const host = hostname.toLowerCase();
  if (HOSTING_PLATFORMS.some((e) => host === e || host.endsWith(`.${e}`))) return null;
  return domain.toLowerCase();
}

export const knownSiteCheck: Check = {
  id: "known_site",
  timeoutMs: 500,
  async check(url): Promise<CheckResult> {
    const domain = findKnownSite(url);
    return {
      check: "known_site",
      signal: "ok",
      points: 0,
      reason: domain ? KNOWN_SITE_REASON : null,
      evidence: { known: domain !== null, ...(domain && { domain }) },
      ms: 0,
    };
  },
};

/** True when `result` is a known_site result that found the page on the known-sites list. */
export function isKnownSiteHit(result: CheckResult): boolean {
  return (
    result.check === "known_site" &&
    result.signal === "ok" &&
    (result.evidence as { known?: unknown } | undefined)?.known === true
  );
}
