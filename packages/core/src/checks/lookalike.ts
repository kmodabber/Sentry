// Lookalike domain check (STY-68, STY-FR-15).
//
// Flags a domain whose NAME (the part before the ending) is a small edit away from a brand's
// real name: paypa1.com for paypal.com, rnicrosoft.com for microsoft.com. The ending is not
// part of the comparison (the follow-up to STY-68 after it marked real country sites such as
// google.ca and amazon.de Dangerous):
//   - Same name, different ending is a real country site, not a fake: google.ca is fine.
//   - The one exception is a .co ending, the classic trick (tdcanadatrust.co, canadapost.co).
//     A real .co site goes in brands/safe-domains.txt (apple.co).
//
// Short names (4 letters or fewer: bbc, nhl, rbc) only count lookalike swaps (0 for o, 1 for l
// or i, rn for m). A plain 1-letter edit around a 3-letter name catches unrelated real sites
// (bbc.com is one edit from rbc.com, nhl.com from dhl.com). Longer names allow up to 2 edits,
// which is what catches rnicrosoft.com (2 edits from microsoft.com) and arnazon.com.
//
// Never flags a brand's own real domain (TC-07), or anything in brands/safe-domains.txt: real
// domains the STY-67 review found sitting one edit from a protected brand (cbc.ca vs nbc.ca,
// ubs.com vs ups.com, bmw.com vs bmo.com) that a pure edit-distance rule can't tell apart on
// its own.

import type { Brand, Check } from "@sentry-ext/contracts";
import { parseUrl } from "@sentry-ext/url-parser";
import brandsJson from "../../../../brands/brands.json";
import safeDomainsRaw from "../../../../brands/safe-domains.txt?raw";

const BRANDS = brandsJson as Brand[];

/** Names (the part before the ending) this length or shorter only allow lookalike swaps. */
const SHORT_NAME_LENGTH = 4;

/** The only ending that counts as a trick when the name is a brand's real name. */
const TRICK_ENDING = "co";

/** Splits "paypal.com" into its name ("paypal") and ending ("com"); "bbc.co.uk" → "bbc", "co.uk". */
function splitDomain(domain: string): { name: string; ending: string } {
  const dot = domain.indexOf(".");
  return dot === -1
    ? { name: domain, ending: "" }
    : { name: domain.slice(0, dot), ending: domain.slice(dot + 1) };
}

/**
 * Folds the swaps phishers use (0 for o, 1 for l or i, rn for m) into one form, so two names
 * that differ only by those swaps come out equal. Used for names of 4 letters or fewer.
 */
function foldSwaps(name: string): string {
  return name.replace(/rn/g, "m").replace(/0/g, "o").replace(/[1i]/g, "l");
}

/**
 * True when `domain` carries a brand's real name with a different ending (google.ca,
 * amazon.de), which is a real country site, not a fake. A .co ending is the one exception:
 * it's the classic one-letter-short trick (tdcanadatrust.co), so it's never treated as real.
 * The real domains themselves return false; they are handled separately.
 */
export function isBrandNameWithOtherEnding(domain: string, brands: Brand[] = BRANDS): boolean {
  const { name, ending } = splitDomain(domain.toLowerCase());
  if (!ending || ending === TRICK_ENDING) return false;
  return brands.some((b) => b.domains.some((d) => splitDomain(d.toLowerCase()).name === name));
}

function parseSafeDomains(raw: string): Set<string> {
  const domains = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => (line.split(",")[0] ?? "").toLowerCase());
  return new Set(domains);
}

export const SAFE_DOMAINS: ReadonlySet<string> = parseSafeDomains(safeDomainsRaw);

/** Levenshtein distance between two strings. */
export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row.push(Math.min(row[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost));
    }
    prev = row;
  }
  return prev[b.length]!;
}

export interface LookalikeMatch {
  /** The brand's real domain this candidate is a lookalike of, e.g. "paypal.com". */
  brandDomain: string;
  edits: number;
}

/**
 * The closest brand domain `candidate` is a lookalike of, within its allowed edit distance,
 * or null if it isn't one (including: it already is a real domain, or it's on the
 * safe-domains allowlist).
 */
export function findLookalike(
  candidate: string,
  brands: Brand[] = BRANDS,
  safeDomains: ReadonlySet<string> = SAFE_DOMAINS,
): LookalikeMatch | null {
  const domain = candidate.toLowerCase();
  if (safeDomains.has(domain)) return null;

  const realDomains = brands.flatMap((b) => b.domains.map((d) => d.toLowerCase()));
  if (realDomains.includes(domain)) return null;

  // Same name, different ending (google.ca): a real country site. Only .co is a trick.
  if (isBrandNameWithOtherEnding(domain, brands)) return null;

  const { name, ending } = splitDomain(domain);
  let best: LookalikeMatch | null = null;
  for (const real of realDomains) {
    const { name: realName } = splitDomain(real);
    let edits: number;
    if (name === realName) {
      // Only reachable with the .co ending: one edit away from the real domain.
      if (ending !== TRICK_ENDING) continue;
      edits = 1;
    } else if (realName.length <= SHORT_NAME_LENGTH) {
      // Short names collide with unrelated real names (bbc/rbc, nhl/dhl): only a swap counts.
      if (foldSwaps(name) !== foldSwaps(realName)) continue;
      edits = Math.max(1, editDistance(name, realName));
    } else {
      edits = editDistance(name, realName);
      if (edits < 1 || edits > 2) continue;
    }
    if (!best || edits < best.edits) best = { brandDomain: real, edits };
  }
  return best;
}

/** The real lookalike check. Brand data and the safe-domains allowlist are loaded once. */
export function createLookalikeCheck(): Check {
  return {
    id: "lookalike",
    timeoutMs: 500,
    async check(url) {
      const started = Date.now();
      const base = { check: "lookalike" as const, ms: 0 };
      const { domain } = parseUrl(url);
      const match = domain ? findLookalike(domain) : null;
      if (!match) {
        return { ...base, signal: "ok", points: 0, reason: null, ms: Date.now() - started };
      }
      return {
        ...base,
        signal: "danger",
        points: 80,
        reason: `This looks like ${match.brandDomain} but it is not.`,
        evidence: { brand: match.brandDomain, edits: match.edits },
        ms: Date.now() - started,
      };
    },
  };
}
