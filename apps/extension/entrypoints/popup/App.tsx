import { useEffect, useState } from "react";
import type { Verdict, VerdictLabel } from "@sentry-ext/contracts";
import { findBrandEvidence, findBrandInSubdomain, highlightDomain, splitHost } from "./domain-diff";
import { partialNotice } from "./partial-notice";

// Popup v0 (Ethan Ung owns this). Wording follows the guide: plain words, never "safe" alone.
const LABEL_TEXT: Record<VerdictLabel, string> = {
  likely_safe: "Likely safe",
  suspicious: "Suspicious",
  dangerous: "Dangerous",
};

// Decorative only: the heading already states the verdict in words.
const LABEL_GLYPH: Record<VerdictLabel, string> = {
  likely_safe: "✓",
  suspicious: "!",
  dangerous: "✕",
};

/** STY-85: the Stage 2 plan's disclaimer, shown only under the likely-safe verdict. */
export function showsNoCheckIsPerfect(verdict: VerdictLabel): boolean {
  return verdict === "likely_safe";
}

/** STY-FR-32: the checked domain, with the part that imitates a brand highlighted. */
function Domain({ verdict }: { verdict: Verdict }) {
  const brand = findBrandEvidence(verdict.checks);
  const split = brand ? splitHost(verdict.host, verdict.registrableDomain) : null;
  if (!brand || !split) return <p className="domain">{verdict.host}</p>;

  const { subdomain, rest } = split;

  // The brand may be sitting verbatim in the subdomain, impersonating the real site
  // (e.g. "paypal.com.secure-login.net") -- check that before diffing the registrable
  // domain, since the registrable domain there is just an unrelated attacker domain,
  // not a typo of the brand.
  const inSubdomain = findBrandInSubdomain(subdomain, brand);
  if (inSubdomain) {
    return (
      <p className="domain">
        {inSubdomain.before}
        <mark
          className="domain-tricky"
          aria-label={`"${brand}" here is not the real address`}
          title={`"${brand}" here is not the real address`}
        >
          {inSubdomain.match}
        </mark>
        {inSubdomain.after}
        {rest}
      </p>
    );
  }

  const segments = highlightDomain(rest, brand);
  if (!segments.some((s) => s.type !== "same")) return <p className="domain">{verdict.host}</p>;

  return (
    <p className="domain">
      {subdomain}
      {segments.map((s, i) => {
        if (s.type === "same") return <span key={i}>{s.text}</span>;
        if (s.type === "changed") {
          return (
            <mark key={i} className="domain-tricky">
              {s.text}
            </mark>
          );
        }
        return (
          <mark
            key={i}
            className="domain-tricky domain-missing"
            aria-label={`missing letter '${s.letter}'`}
            title={`missing letter '${s.letter}'`}
          >
            ‸
          </mark>
        );
      })}
    </p>
  );
}

export type State =
  { kind: "loading" } | { kind: "error"; message: string } | { kind: "done"; verdict: Verdict };

// Longer than the pipeline's 3 s cap on each check: only reached if no answer ever comes.
const LOAD_TIMEOUT_MS = 10_000;

const LOAD_FAILED: State = {
  kind: "error",
  message: "Something went wrong, so this page wasn't checked. Close this and try again.",
};

async function checkActiveTab(): Promise<State> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return { kind: "error", message: "PhishClaw can't read this page's address." };
  const res = await browser.runtime.sendMessage({ type: "check-page", url: tab.url });
  if (!res) return LOAD_FAILED;
  if ("error" in res) return { kind: "error", message: res.error };
  return { kind: "done", verdict: res as Verdict };
}

/** Always settles on a verdict or an error, so the popup can't stay on loading (STY-FR-33). */
export async function loadState(): Promise<State> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<State>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          kind: "error",
          message:
            "This is taking too long, so this page wasn't checked. Close this and try again.",
        }),
      LOAD_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([checkActiveTab(), timeout]);
  } catch {
    return LOAD_FAILED;
  } finally {
    clearTimeout(timer);
  }
}

export default function App() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    loadState().then(setState);
  }, []);

  return <Popup state={state} />;
}

export function Popup({ state }: { state: State }) {
  if (state.kind === "loading") {
    return (
      <main className="popup">
        <p className="loading" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          Checking this page…
        </p>
      </main>
    );
  }
  if (state.kind === "error") return <main className="popup">{state.message}</main>;

  const v = state.verdict;
  const notice = partialNotice(v);
  return (
    <main className={`popup verdict-${v.verdict}`}>
      <div className="headline">
        <span className="verdict-icon" aria-hidden="true">
          {LABEL_GLYPH[v.verdict]}
        </span>
        <h1>{LABEL_TEXT[v.verdict]}</h1>
      </div>
      {notice.warning && (
        <p className="partial-warning">
          <span className="partial-icon" aria-hidden="true">
            !
          </span>
          <span>
            <strong>Incomplete result:</strong> {notice.warning}
          </span>
        </p>
      )}
      <Domain verdict={v} />
      <p className="score">Risk score: {v.score} / 100</p>
      {v.reasons.length > 0 ? (
        <ul>
          {v.reasons.map((r, i) => (
            <li key={i}>
              {r.text}
              {r.source === "google" && (
                <span className="attribution">Advisory provided by Google</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {v.partial
            ? "The checks that ran didn't find warning signs on this page."
            : "We didn't find warning signs on this page."}
        </p>
      )}
      {notice.skipped && <p className="partial-skipped">{notice.skipped}</p>}
      {showsNoCheckIsPerfect(v.verdict) && <p className="disclaimer">No check is perfect.</p>}
    </main>
  );
}
