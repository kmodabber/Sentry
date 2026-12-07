"""Train and choose the model (STY-79, FR-26). Owner: Ethan Rajack. Doc 02, section 5.

Candidates, trained on the C5 features (STY-77 export) and the FR-25 train split (STY-78):
- logistic regression (standardised features)
- LightGBM, 200 small trees

Both are calibrated with Platt scaling fitted on validation (Sep 2025), so 0.8 means about an
80% chance of phishing. Each model's threshold is set on validation for 1% false alarms.

Decision (doc 02): LightGBM is chosen only if it catches at least 3 more percentage points of
phishing at 1% false alarms on the test split. Both models are measured at exactly 1% false
alarms on test so the comparison is fair; that is a measurement only, the shipped threshold
still comes from validation.

Writes <features-dir>/model_choice.md and the chosen model to ml/models/ (gitignored).

Usage (from ml/, venv active):
    python -m sentry_ml.model_choice ../data/features
"""

from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path

import joblib
import lightgbm as lgb
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from sentry_ml.baseline import (
    feature_names,
    labels,
    load_split,
    num,
    pct,
    rates,
    safe_auc,
    threshold_at_fpr,
)

MIN_GAIN = 0.03
MODELS_DIR = Path(__file__).resolve().parents[1] / "models"
LGBM_PARAMS = {
    "n_estimators": 200,
    "num_leaves": 15,
    "learning_rate": 0.1,
    "min_child_samples": 100,
    "random_state": 0,
    "verbose": -1,
}


class Calibrated:
    """A fitted model plus Platt scaling: p = 1 / (1 + exp(-(a * raw + b)))."""

    def __init__(self, model, kind: str):
        self.model = model
        self.kind = kind  # "logreg" or "lightgbm"
        self.a = 1.0
        self.b = 0.0
        self.threshold = 0.5

    def raw(self, x: np.ndarray) -> np.ndarray:
        """Uncalibrated score (log-odds)."""
        if self.kind == "lightgbm":
            return self.model.predict(x, raw_score=True)
        return self.model.decision_function(x)

    def fit_calibration(self, x: np.ndarray, y: np.ndarray) -> None:
        platt = LogisticRegression(C=1e6, max_iter=1000)
        platt.fit(self.raw(x).reshape(-1, 1), y)
        self.a = float(platt.coef_[0][0])
        self.b = float(platt.intercept_[0])

    def proba(self, x: np.ndarray) -> np.ndarray:
        return 1.0 / (1.0 + np.exp(-(self.a * self.raw(x) + self.b)))


@dataclass
class Result:
    name: str
    model: Calibrated
    val_auc: float
    test_auc: float
    test_detection_at_1pct: float  # measured at exactly 1% false alarms on test (the decision)
    shipped_detection: float  # test detection at the validation threshold
    shipped_false_alarms: float  # test false alarms at the validation threshold
    test_brier: float


def train_logreg(x: np.ndarray, y: np.ndarray) -> Calibrated:
    pipe = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000))
    pipe.fit(x, y)
    return Calibrated(pipe, "logreg")


def train_lightgbm(x: np.ndarray, y: np.ndarray) -> Calibrated:
    model = lgb.LGBMClassifier(**LGBM_PARAMS)
    model.fit(x, y)
    return Calibrated(model, "lightgbm")


def detection_at_fpr(y: np.ndarray, p: np.ndarray, fpr: float = 0.01) -> float:
    """Share of phishing caught when at most `fpr` of benign is flagged on this same data."""
    return rates(y, p, threshold_at_fpr(y, p, fpr))[0]


def evaluate(name: str, model: Calibrated, xv, yv, xt, yt) -> Result:
    model.fit_calibration(xv, yv)
    pv, pt = model.proba(xv), model.proba(xt)
    model.threshold = threshold_at_fpr(yv, pv)
    shipped_det, shipped_fa = rates(yt, pt, model.threshold)
    return Result(
        name=name,
        model=model,
        val_auc=safe_auc(yv, pv),
        test_auc=safe_auc(yt, pt),
        test_detection_at_1pct=detection_at_fpr(yt, pt),
        shipped_detection=shipped_det,
        shipped_false_alarms=shipped_fa,
        test_brier=float(brier_score_loss(yt, pt)),
    )


def choose(logreg: Result, lgbm: Result) -> tuple[Result, float]:
    gain = lgbm.test_detection_at_1pct - logreg.test_detection_at_1pct
    return (lgbm if gain >= MIN_GAIN else logreg), gain


def run(features_dir: Path, models_dir: Path = MODELS_DIR) -> str:
    features = feature_names(features_dir)
    train, val, test = (load_split(features_dir, s) for s in ("train", "val", "test"))
    xtr, ytr = train[features].to_numpy(), labels(train)
    xv, yv = val[features].to_numpy(), labels(val)
    xt, yt = test[features].to_numpy(), labels(test)

    logreg = evaluate("Logistic regression", train_logreg(xtr, ytr), xv, yv, xt, yt)
    lgbm = evaluate("LightGBM", train_lightgbm(xtr, ytr), xv, yv, xt, yt)
    winner, gain = choose(logreg, lgbm)

    models_dir.mkdir(parents=True, exist_ok=True)
    joblib.dump(winner.model, models_dir / "chosen_model.joblib")

    lines = [
        "# Model choice (STY-79)",
        "",
        f"Train {len(train):,}, validation {len(val):,}, test {len(test):,}.",
        "",
        (
            "| Model | Val AUC | Test AUC | Test detection at 1% false alarms | "
            "Shipped threshold on test (detection / false alarms) | Test Brier |"
        ),
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for r in (logreg, lgbm):
        lines.append(
            f"| {r.name} | {num(r.val_auc)} | {num(r.test_auc)} | "
            f"{pct(r.test_detection_at_1pct)} | "
            f"{pct(r.shipped_detection)} / {pct(r.shipped_false_alarms)} | {r.test_brier:.3f} |"
        )
    lines += [
        "",
        (
            f"LightGBM minus logistic regression at 1% false alarms: {gain * 100:+.1f} points "
            f"(needs +{MIN_GAIN * 100:.1f}). Chosen: **{winner.name}**."
        ),
    ]
    return "\n".join(lines) + "\n"


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: python -m sentry_ml.model_choice <features-dir>")
        return 2
    features_dir = Path(argv[0])
    report = run(features_dir)
    (features_dir / "model_choice.md").write_text(report, encoding="utf-8")
    print(report)
    return 0


if __name__ == "__main__":
    # Run through the package import, so the saved model refers to
    # sentry_ml.model_choice.Calibrated (loadable later), not __main__.Calibrated.
    import importlib

    raise SystemExit(importlib.import_module("sentry_ml.model_choice").main(sys.argv[1:]))
