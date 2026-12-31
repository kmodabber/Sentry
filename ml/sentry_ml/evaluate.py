"""Offline evaluation report and model card (STY-80, FR-27). Owner: Ethan Rajack.

Evaluates the model chosen in STY-79 (ml/models/chosen_model.joblib) and writes
ml/MODEL_CARD.md with:

- on the PhreshPhish test split: ROC-AUC, detection at 1% and 0.1% false alarms, the shipped
  threshold's detection and false alarms, precision at 1%, 10% and 50% phishing, and results
  per test month
- on test set v1 (eval/testset_v1.csv): the fresh OpenPhish phishing, false alarms per
  benign source, and the Canadian slice

"Detection at X% false alarms" is measured at exactly X% on the data being reported. The
shipped threshold was set on validation (STY-79) and is reported separately, as it is what
users would actually get.

Test set v1 URLs are refanged in memory only and piped to the STY-77 Node export, so the
browser's feature code computes them; no live URL is written to disk or printed (doc 09).

Usage (from ml/, venv active, after `pnpm install` at the repo root):
    python -m sentry_ml.evaluate ../data/features
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import joblib
import pandas as pd

from sentry_ml.baseline import labels, load_split, num, pct, rates, safe_auc
from sentry_ml.model_choice import detection_at_fpr

ML_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_DIR.parent
MODEL_PATH = ML_DIR / "models" / "chosen_model.joblib"
CARD_PATH = ML_DIR / "MODEL_CARD.md"
TESTSET_PATH = REPO_ROOT / "eval" / "testset_v1.csv"
BRANDS_PATH = REPO_ROOT / "brands" / "brands.json"
FEATURES_PKG = REPO_ROOT / "packages" / "features"
BASE_RATES = (0.01, 0.10, 0.50)


def refang(url_defanged: str) -> str:
    """hxxp(s) -> http(s) and [.] -> '.'. In memory only."""
    url = url_defanged.replace("[.]", ".")
    for fake, real in (("hxxps://", "https://"), ("hxxp://", "http://")):
        if url.lower().startswith(fake):
            return real + url[len(fake) :]
    return url


def precision_at(base_rate: float, detection: float, false_alarms: float) -> float:
    """Share of flagged URLs that are phishing when `base_rate` of URLs are phishing."""
    caught = base_rate * detection
    wrong = (1 - base_rate) * false_alarms
    return caught / (caught + wrong) if caught + wrong > 0 else float("nan")


def export_testset_features(testset: Path, out_csv: Path) -> dict:
    """Refang test set v1 in memory and pipe it to the Node feature export (STY-77)."""
    df = pd.read_csv(testset, dtype=str, keep_default_na=False)
    lines = "\n".join(
        json.dumps(
            {
                "url": refang(r.url_defanged),
                "id": r.id,
                "label": r.label,
                "source": r.source,
                "slice": r.slice,
                "brand": r.brand,
            }
        )
        for r in df.itertuples()
    )
    tsx = next(
        (
            p
            for p in (FEATURES_PKG / "node_modules/.bin/tsx", REPO_ROOT / "node_modules/.bin/tsx")
            if p.exists()
        ),
        None,
    )
    if tsx is None:
        raise RuntimeError("tsx not found: run `pnpm install` at the repo root first")
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        [str(tsx), "scripts/export-features.ts", "/dev/stdin", str(out_csv.resolve())],
        input=lines,
        text=True,
        cwd=FEATURES_PKG,
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        safe = [line for line in proc.stderr.splitlines() if "://" not in line][-5:]
        raise RuntimeError("feature export failed:\n" + "\n".join(safe))
    return json.loads(out_csv.with_name(out_csv.name + ".meta.json").read_text())


def canadian_brand_ids(path: Path = BRANDS_PATH) -> set[str]:
    if not path.exists():
        return set()
    return {
        b["id"] for b in json.loads(path.read_text(encoding="utf-8")) if b.get("country") == "CA"
    }


def phreshphish_section(model, test: pd.DataFrame, features: list[str]) -> tuple[list[str], dict]:
    y, p = labels(test), model.proba(test[features].to_numpy())
    det, fa = rates(y, p, model.threshold)
    stats = {"phish_share": float(y.mean()), "shipped_fa": fa}
    lines = [
        f"PhreshPhish later-dated test split: {len(test):,} rows, {y.mean():.1%} phishing.",
        "",
        "| Measure | Value |",
        "| --- | --- |",
        f"| ROC-AUC | {num(safe_auc(y, p))} |",
        f"| Detection at 1% false alarms | {pct(detection_at_fpr(y, p, 0.01))} |",
        f"| Detection at 0.1% false alarms | {pct(detection_at_fpr(y, p, 0.001))} |",
        f"| Shipped threshold ({model.threshold:.3f}): detection | {pct(det)} |",
        f"| Shipped threshold: false alarms | {pct(fa)} |",
    ]
    for rate in BASE_RATES:
        lines.append(
            f"| Precision when {rate:.0%} of URLs are phishing (shipped threshold) | "
            f"{pct(precision_at(rate, det, fa))} |"
        )
    lines += [
        "",
        "Per test month (shipped threshold):",
        "",
        "| Month | Rows | Phishing | ROC-AUC | Detection | False alarms |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for month in sorted(test["month"].unique()):
        m = (test["month"] == month).to_numpy()
        d, f = rates(y[m], p[m], model.threshold)
        lines.append(
            f"| {month} | {int(m.sum()):,} | {y[m].mean():.1%} | {num(safe_auc(y[m], p[m]))} | "
            f"{pct(d)} | {pct(f)} |"
        )
    if "host_in_train" in test.columns:
        stats["host_in_train"] = float(test["host_in_train"].astype(bool).mean())
    return lines, stats


def testset_section(
    model, v1: pd.DataFrame, features: list[str], meta: dict, ca_brands: set[str]
) -> tuple[list[str], dict]:
    y, p = labels(v1), model.proba(v1[features].to_numpy())
    flagged = p >= model.threshold
    phish = v1["label"] == "phish"
    ca_phish = int((phish & (v1["slice"] == "canada")).sum())
    lines = [
        (
            f"Test set v1 (eval/testset_v1.csv): {meta['kept']:,} rows scored, "
            f"{meta['droppedUnparseable']} dropped (URL won't parse, so no features)."
        ),
        "",
        "| Rows | Count | Result at the shipped threshold |",
        "| --- | --- | --- |",
        f"| All | {len(v1):,} | ROC-AUC {num(safe_auc(y, p))} |",
        (
            f"| Fresh OpenPhish phishing (first seen Nov 16-30 2026) | {int(phish.sum())} | "
            f"detection {pct(float(flagged[phish.to_numpy()].mean()))} |"
        ),
    ]
    for source, name in (("phreshphish", "PhreshPhish benign"), ("manual", "Hard benign")):
        m = ((v1["source"] == source) & ~phish).to_numpy()
        lines.append(f"| {name} | {int(m.sum())} | false alarms {pct(float(flagged[m].mean()))} |")
    ca_benign = ((~phish) & v1["brand"].isin(ca_brands)).to_numpy()
    lines.append(
        f"| Benign pages of Canadian brands | {int(ca_benign.sum())} | "
        f"false alarms {pct(float(flagged[ca_benign].mean())) if ca_benign.any() else 'n/a'} |"
    )
    lines.append(
        f"| Canadian slice phishing | {ca_phish} | "
        + (
            "detection not measurable (too few rows)"
            if ca_phish < 30
            else f"detection {pct(float(flagged[(phish & (v1['slice'] == 'canada')).to_numpy()].mean()))}"
        )
        + " |"
    )
    return lines, {"ca_phish": ca_phish}


def model_card(
    model, features_meta: dict, train: pd.DataFrame, pp: list[str], v1: list[str], stats: dict
) -> str:
    months = sorted(train["month"].unique()) if "month" in train.columns else []
    trained_on = (
        f"PhreshPhish train, {months[0]} to {months[-1]}" if months else "PhreshPhish train"
    )
    kind = (
        "LightGBM, 200 trees of up to 15 leaves"
        if model.kind == "lightgbm"
        else "Logistic regression"
    )
    limits = [
        (
            "No benign IP-address URLs in training (STY-100). `is_ip_host` and `has_port` are 100% "
            "phishing in training, so the model treats them as strong phishing signs."
        ),
        (
            "Uneven monthly phishing share in training: Jul 2024 and Nov 2024 to Apr 2025 are almost "
            "all phishing, and May 2025 has no data."
        ),
        (
            f"The test split is {stats['phish_share']:.1%} phishing, far above real browsing, so "
            "precision is shown at 1%, 10% and 50% phishing instead."
        ),
        (
            f"The threshold drifts on later data: set for 1% false alarms on validation, it gives "
            f"{stats['shipped_fa']:.1%} on the test split."
        ),
        (
            f"Canadian phishing is not measured: test set v1 has {stats['ca_phish']} Canadian-brand "
            "phishing URLs, because the OpenPhish feed carries almost none."
        ),
    ]
    if "host_in_train" in stats:
        limits.append(
            f"{stats['host_in_train']:.0%} of test-split rows come from a host also seen in "
            "training, which can flatter the test-split numbers."
        )
    lines = [
        "# Model card: Sentry URL model",
        "",
        "Generated by `python -m sentry_ml.evaluate` (STY-80). Do not edit by hand.",
        "",
        "## Model",
        "",
        f"- Type: {kind} (chosen in STY-79)",
        (
            f"- Input: the {len(features_meta['features'])} C5 URL features, "
            f"spec hash `{features_meta['specHash'][:12]}`"
        ),
        f"- Trained on: {trained_on}",
        "- Calibration: Platt scaling on validation (Sep 2025)",
        f"- Threshold: {model.threshold:.3f}, set on validation for 1% false alarms",
        "",
        "## Intended use",
        "",
        (
            "A second opinion on a page's URL when no feed or list knows it (doc 02). One signal among "
            "Sentry's checks, not a verdict on its own."
        ),
        "",
        "## Results",
        "",
        *pp,
        "",
        *v1,
        "",
        "## Known limits",
        "",
        *[f"- {x}" for x in limits],
    ]
    return "\n".join(lines) + "\n"


def run(features_dir: Path, model_path: Path, v1_csv: Path, v1_meta: dict) -> str:
    model = joblib.load(model_path)
    features_meta = json.loads((features_dir / "train.csv.meta.json").read_text())
    features = list(features_meta["features"])
    train, test = load_split(features_dir, "train"), load_split(features_dir, "test")
    v1 = pd.read_csv(v1_csv, dtype={"brand": str, "slice": str, "source": str}).fillna(
        {"brand": ""}
    )
    pp, pp_stats = phreshphish_section(model, test, features)
    v1_lines, v1_stats = testset_section(model, v1, features, v1_meta, canadian_brand_ids())
    return model_card(model, features_meta, train, pp, v1_lines, pp_stats | v1_stats)


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: python -m sentry_ml.evaluate <features-dir>")
        return 2
    features_dir = Path(argv[0])
    v1_csv = features_dir / "testset_v1.csv"
    v1_meta = export_testset_features(TESTSET_PATH, v1_csv)
    card = run(features_dir, MODEL_PATH, v1_csv, v1_meta)
    CARD_PATH.write_text(card, encoding="utf-8")
    print(card)
    print(f"wrote {CARD_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
