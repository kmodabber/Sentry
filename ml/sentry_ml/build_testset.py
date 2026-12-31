"""Build test set v1 (STY-92, FR-39). Owner: Ethan Rajack. Format: C6 (eval/README.md).

v1 = 500 phishing + 500 benign:
- phishing: OpenPhish URLs first seen after Nov 15 2026 (STY-113 collector; laptop and
  GitHub Action copies merged, earliest first-seen kept), at most 3 per domain, sampled
- benign: the 250 hand-checked hard benign URLs (STY-116, slice hard_benign) and 250 benign
  rows from the PhreshPhish TEST split (never used for training), sampled

Every URL is written defanged. A brand from brands/brands.json (C4) is attached when the URL
mentions one; phishing that imitates a Canadian brand goes in the canada slice. The result is
checked with the C6 checker before it is written. Sampling uses a fixed seed, so the same
inputs always give the same file. Prints counts only, never a URL (doc 09).

Usage (from ml/, venv active):
    python -m sentry_ml.build_testset \\
        --openphish ~/dev/Sentry/data/openphish/collected.csv \\
        --hard-benign ~/dev/Sentry/data/hard_benign/hard_benign_250.csv \\
        --phreshphish-test ../data/phresh_test.parquet
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from datetime import UTC, datetime
from pathlib import Path

import pandas as pd

from sentry_ml import testset as c6

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_PATH = REPO_ROOT / "eval" / "testset_v1.csv"
BRANDS_JSON = REPO_ROOT / "brands" / "brands.json"

PHISH_AFTER = "2026-11-16"  # "collected after Nov 15"
N_PHISH, N_HARD, N_PHRESH = 500, 250, 250
MAX_PER_DOMAIN = 3
SEED = 20261127  # the planned freeze date


def defang(url: str) -> str:
    """hxxp(s) for the scheme and [.] for every dot in the host."""
    url = url.strip()
    scheme, sep, rest = url.partition("://")
    if not sep:
        return url
    end = min((i for i in (rest.find(c) for c in "/?#") if i != -1), default=len(rest))
    return (
        scheme.lower().replace("http", "hxxp") + "://" + rest[:end].replace(".", "[.]") + rest[end:]
    )


def load_brands(path: Path = BRANDS_JSON) -> list[dict]:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []


SHORT_KEYWORD = 4  # keywords this short (td, rbc, bmo) must be a whole word


def match_brand(url_defanged: str, brands: list[dict]) -> dict | None:
    """First brand the URL names (text only).

    - A brand domain matches when the host is that domain or a subdomain of it.
    - A short keyword (4 characters or fewer, like "td") must be a whole word of the URL, so
      it doesn't match inside "ltd" or "std".
    - A longer keyword matches anywhere, with or without its dashes, so "e-transfer" finds
      "etransfers" and "secure-e-transfer".
    """
    text = url_defanged.replace("[.]", ".").lower()
    squashed = text.replace("-", "")
    host = c6.defanged_host(url_defanged) or ""
    words = set(re.split(r"[^a-z0-9]+", text))
    for b in brands:
        if any(host == d or host.endswith("." + d) for d in b.get("domains", [])):
            return b
        for k in [b["id"], *b.get("keywords", [])]:
            k = (k or "").lower()
            if not k:
                continue
            if len(k.replace("-", "")) <= SHORT_KEYWORD:
                if k in words:
                    return b
            elif k in text or k.replace("-", "") in squashed:
                return b
    return None


def load_openphish(paths: list[Path]) -> pd.DataFrame:
    """Merge collector copies; keep each URL once with its earliest first-seen time."""
    frames = [pd.read_csv(p) for p in paths]
    df = pd.concat(frames, ignore_index=True)
    df = df.sort_values("first_seen_utc").drop_duplicates("url_defanged", keep="first")
    return df


def pick_phish(op: pd.DataFrame) -> pd.DataFrame:
    fresh = op[op["first_seen_utc"] >= PHISH_AFTER]
    fresh = fresh.sample(frac=1, random_state=SEED)  # shuffle, then cap per domain
    capped = fresh.groupby("domain", group_keys=False).head(MAX_PER_DOMAIN)
    if len(capped) < N_PHISH:
        raise ValueError(
            f"only {len(capped)} OpenPhish URLs after {PHISH_AFTER} (max {MAX_PER_DOMAIN} per "
            f"domain); need {N_PHISH}. Merge the GitHub Action export or wait for more."
        )
    out = capped.sample(n=N_PHISH, random_state=SEED)
    return pd.DataFrame(
        {
            "url_defanged": out["url_defanged"],
            "label": "phish",
            "source": "openphish",
            "collected_on": out["first_seen_utc"].str[:10],
        }
    )


def pick_hard_benign(path: Path, collected_on: str) -> pd.DataFrame:
    rows = list(csv.DictReader(path.open(encoding="utf-8")))
    if len(rows) < N_HARD:
        raise ValueError(f"only {len(rows)} hard benign URLs; need {N_HARD}")
    urls = [defang(r["url"]) for r in rows[:N_HARD]]
    return pd.DataFrame(
        {"url_defanged": urls, "label": "benign", "source": "manual", "collected_on": collected_on}
    )


def pick_phreshphish_benign(path: Path, exclude: set[str]) -> pd.DataFrame:
    test = pd.read_parquet(path, columns=["url", "label", "date"])
    benign = test[test["label"] == "benign"].copy()
    benign["url_defanged"] = benign["url"].map(defang)
    # C6 forbids a live link anywhere in the URL (e.g. redirect parameters), so skip those.
    benign = benign[benign["url_defanged"].map(c6.check_url).isna()]
    benign = benign[~benign["url_defanged"].isin(exclude)]
    out = benign.sample(n=N_PHRESH, random_state=SEED)
    dates = pd.to_datetime(out["date"], utc=True).dt.strftime("%Y-%m-%d")
    return pd.DataFrame(
        {
            "url_defanged": out["url_defanged"],
            "label": "benign",
            "source": "phreshphish",
            "collected_on": dates,
        }
    )


def build(
    openphish: list[Path], hard_benign: Path, phreshphish_test: Path, hard_collected_on: str
) -> pd.DataFrame:
    brands = load_brands()
    phish = pick_phish(load_openphish(openphish))
    hard = pick_hard_benign(hard_benign, hard_collected_on)
    phresh = pick_phreshphish_benign(
        phreshphish_test, set(phish["url_defanged"]) | set(hard["url_defanged"])
    )

    df = pd.concat([phish, hard, phresh], ignore_index=True)
    matched = df["url_defanged"].map(lambda u: match_brand(u, brands))
    df["brand"] = matched.map(lambda b: b["id"] if b else "")
    is_ca = matched.map(lambda b: bool(b) and b.get("country") == "CA")
    df["slice"] = "general"
    df.loc[(df["label"] == "phish") & is_ca, "slice"] = "canada"
    df.loc[df["source"] == "manual", "slice"] = "hard_benign"
    df.insert(0, "id", [f"v1-{i:04d}" for i in range(1, len(df) + 1)])
    return df[c6.COLUMNS]


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Build eval/testset_v1.csv (C6).")
    p.add_argument("--openphish", type=Path, nargs="+", required=True)
    p.add_argument("--hard-benign", type=Path, required=True)
    p.add_argument("--phreshphish-test", type=Path, required=True)
    p.add_argument("--hard-collected-on", default=datetime.now(tz=UTC).date().isoformat())
    p.add_argument("--out", type=Path, default=OUT_PATH)
    args = p.parse_args(argv)

    df = build(args.openphish, args.hard_benign, args.phreshphish_test, args.hard_collected_on)
    rows = df.astype(str).to_dict("records")
    errors = c6.validate_rows(c6.COLUMNS, rows, {b["id"] for b in load_brands()} or None)
    if errors:
        print(f"C6 check failed ({len(errors)} problems), nothing written:")
        for e in errors[:20]:
            print("  -", e)
        return 1

    args.out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(args.out, index=False)
    print(f"wrote {args.out}: {len(df)} rows")
    print(df.groupby(["label", "source", "slice"]).size().to_string())
    print(f"rows with a brand: {(df['brand'] != '').sum()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
