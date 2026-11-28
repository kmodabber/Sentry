// Brand in the wrong place check (STY-70, STY-FR-17).
//
// Flags a brand keyword appearing as a whole word in the subdomain or the registrable domain's
// own label, while the page isn't actually on any of our tracked real domains. The path is not
// searched (follow-up to STY-70): real pages mention brands in paths all the time
// (en.wikipedia.org/wiki/PayPal, github.com/microsoft/vscode, reddit.com/r/apple), and a path
// match alone scored enough to make every one of them Suspicious.
// Whole-word matching (matchesBrandKeyword, STY-67) catches both shapes the same way:
// interac.etransfer-refund.com (keyword in the subdomain) and interac-etransfer.com (keyword
// hyphenated into the domain's own label) both split into an "interac" token.
//
// Never flags any of our tracked real domains (not just the brand whose keyword matched) —
// visiting a genuine microsoft.com page never gets checked against paypal's keywords either.
// A keyword still catches an unrelated real site that happens to mention a brand name
// (a news article about a PayPal scam, say); that residual risk is accepted here the same way
// doc 02's known-sites cap (FR-19, checks/known-site.ts) handles it project-wide, which is
// why this is "warn" and moderate points, not "danger" — a brand mention alone isn't proof.

import type { Brand, Check, ParsedUrl } from "@sentry-ext/contracts";
import { matchesBrandKeyword } from "@sentry-ext/contracts";
import { parseUrl } from "@sentry-ext/url-parser";
import brandsJson from "../../../../brands/brands.json";
import { isBrandNameWithOtherEnding, SAFE_DOMAINS } from "./lookalike";

const BRANDS = brandsJson as Brand[];

export interface BrandMisuseMatch {
  brand: Brand;
  /** Which part of the URL the keyword was found in. */
  where: "subdomain" | "domain";
}

/**
 * The brand whose keyword `parsed` mentions outside its own real domain, or null. `parsed`
 * only needs subdomain, domain and path — the full ParsedUrl works too.
 */
export function findBrandMisuse(
  parsed: Pick<ParsedUrl, "subdomain" | "domain">,
  brands: Brand[] = BRANDS,
): BrandMisuseMatch | null {
  const { subdomain, domain } = parsed;
  const realDomains = new Set(brands.flatMap((b) => b.domains.map((d) => d.toLowerCase())));
  if (domain && realDomains.has(domain.toLowerCase())) return null;
  // A brand's own name with another ending (google.ca) is a real country site, and so is
  // anything on the safe-domains list (apple.co). The lookalike check has the same rule.
  if (
    domain &&
    (SAFE_DOMAINS.has(domain.toLowerCase()) || isBrandNameWithOtherEnding(domain, brands))
  ) {
    return null;
  }

  // The path is deliberately not searched: a brand name in a path is what real pages do
  // (en.wikipedia.org/wiki/PayPal, github.com/microsoft/vscode, reddit.com/r/apple). Only the
  // subdomain and the domain's own name show a site pretending to be the brand.
  const parts: { where: BrandMisuseMatch["where"]; text: string }[] = [
    ...(subdomain ? [{ where: "subdomain" as const, text: subdomain }] : []),
    ...(domain ? [{ where: "domain" as const, text: domain }] : []),
  ];

  for (const brand of brands) {
    for (const keyword of brand.keywords) {
      const hit = parts.find((part) => matchesBrandKeyword(part.text, keyword));
      if (hit) return { brand, where: hit.where };
    }
  }
  return null;
}

/** The real brand-in-the-wrong-place check. */
export function createBrandMisuseCheck(): Check {
  return {
    id: "brand_misuse",
    timeoutMs: 500,
    async check(url) {
      const started = Date.now();
      const base = { check: "brand_misuse" as const, ms: 0 };
      const parsed = parseUrl(url);
      const match = findBrandMisuse(parsed);
      if (!match) {
        return { ...base, signal: "ok", points: 0, reason: null, ms: Date.now() - started };
      }
      return {
        ...base,
        signal: "warn",
        points: 50,
        reason: `It mentions ${match.brand.name}, but the site is ${parsed.domain ?? parsed.hostname}.`,
        evidence: { brand: match.brand.domains[0]! },
        ms: Date.now() - started,
      };
    },
  };
}
