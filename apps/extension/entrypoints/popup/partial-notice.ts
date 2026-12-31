import type { Verdict } from "@sentry-ext/contracts";

const CHECK_NAMES: Record<string, string> = {
  safebrowsing: "Google Safe Browsing",
  openphish: "the OpenPhish phishing list",
  urlhaus: "the URLhaus malware list",
  domain_age: "the domain age check",
  ml: "the machine-learning check",
  lookalike: "the lookalike check",
  homograph: "the disguised letters check",
  brand_misuse: "the brand name check",
  red_flags: "the risky address check",
  known_site: "the known sites check",
  page: "the page check",
};
const UNKNOWN_CHECK_NAME = "another check";

const NETWORK_CHECKS: ReadonlySet<string> = new Set([
  "safebrowsing",
  "openphish",
  "urlhaus",
  "domain_age",
]);

export interface PartialNotice {
  /** Checks that failed, or null when none did. */
  warning: string | null;
  /** Checks that don't apply to this page, or null when none were skipped. */
  skipped: string | null;
}

function namesOf(ids: string[]): string[] {
  return [...new Set(ids.map((id) => CHECK_NAMES[id] ?? UNKNOWN_CHECK_NAME))];
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the popup says about the checks in verdict.missing (STY-FR-33, TC-02). */
export function partialNotice(verdict: Verdict): PartialNotice {
  const signals = new Map<string, string>(verdict.checks.map((c) => [c.check, c.signal]));
  const isWebPage = /^https?:/i.test(verdict.url);

  // The feeds only list web pages, so a feed that failed elsewhere had nothing to find.
  const isSkipped = (id: string) =>
    signals.get(id) === "skipped" || (!isWebPage && NETWORK_CHECKS.has(id));
  const skipped = verdict.missing.filter(isSkipped);
  const failed = verdict.missing.filter((id) => !isSkipped(id));
  const failedNetwork = failed.filter((id) => NETWORK_CHECKS.has(id));
  const failedLocal = failed.filter((id) => !NETWORK_CHECKS.has(id));

  const sentences: string[] = [];
  if (failedNetwork.length > 0) {
    const names = namesOf(failedNetwork);
    const anyNetworkCheckRan = verdict.checks.some(
      (c) => NETWORK_CHECKS.has(c.check) && !(verdict.missing as string[]).includes(c.check),
    );
    const effect = anyNetworkCheckRan
      ? `this result doesn't include ${names.length > 1 ? "them" : "it"}`
      : "this result only uses PhishClaw's own checks";
    sentences.push(`${joinNames(names)} couldn't be reached, so ${effect}.`);
  }
  if (failedLocal.length > 0) {
    const names = namesOf(failedLocal);
    sentences.push(
      `${joinNames(names)} didn't finish, so this result doesn't include ${names.length > 1 ? "them" : "it"}.`,
    );
  }

  const skippedNames = namesOf(skipped);
  return {
    warning:
      sentences.length > 0
        ? sentences.map((s, i) => (i === 0 ? s : capitalize(s))).join(" ")
        : null,
    skipped:
      skippedNames.length > 0
        ? capitalize(
            `${joinNames(skippedNames)} ${skippedNames.length > 1 ? "don't" : "doesn't"} apply to this kind of page.`,
          )
        : null,
  };
}
