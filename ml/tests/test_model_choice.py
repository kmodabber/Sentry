"""Tests for STY-79 model choice. Synthetic feature tables only, no URLs."""

import json

import joblib
import numpy as np
import pandas as pd
import pytest

from sentry_ml import model_choice as mc

FEATURES = ["a", "b", "c"]


def make_split(n: int, seed: int) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    a, b = rng.normal(0, 1, n), rng.normal(0, 1, n)
    # phishing when a and b share a sign: trees can learn this, a straight line can't
    y = ((a * b) > 0).astype(int) ^ (rng.random(n) < 0.05)
    return pd.DataFrame(
        {"label": np.where(y == 1, "phish", "benign"), "a": a, "b": b, "c": rng.normal(0, 1, n)}
    )


@pytest.fixture
def features_dir(tmp_path):
    make_split(4000, 1).to_csv(tmp_path / "train.csv", index=False)
    make_split(2000, 2).to_csv(tmp_path / "val.csv", index=False)
    make_split(2000, 3).to_csv(tmp_path / "test.csv", index=False)
    (tmp_path / "train.csv.meta.json").write_text(json.dumps({"features": FEATURES}))
    return tmp_path


def result(det: float) -> mc.Result:
    return mc.Result("x", None, 0.9, 0.9, det, det, 0.01, 0.1)


def test_lightgbm_needs_three_more_points():
    lr = result(0.50)
    assert mc.choose(lr, result(0.52))[0] is lr
    lgbm = result(0.531)
    assert mc.choose(lr, lgbm)[0] is lgbm


def test_detection_at_fpr_holds_false_alarms_to_one_percent():
    rng = np.random.default_rng(0)
    y = np.array([0] * 2000 + [1] * 500)
    p = np.concatenate([rng.random(2000) * 0.8, 0.5 + rng.random(500) * 0.5])
    t = mc.threshold_at_fpr(y, p, 0.01)
    assert mc.rates(y, p, t)[1] <= 0.01
    assert 0 < mc.detection_at_fpr(y, p) < 1


def test_calibration_keeps_the_ranking():
    rng = np.random.default_rng(0)
    x = rng.normal(0, 1, (500, 3))
    y = (x[:, 0] + rng.normal(0, 0.5, 500) > 0).astype(int)
    model = mc.train_logreg(x, y)
    before = np.argsort(model.raw(x))
    model.fit_calibration(x, y)
    assert (np.argsort(model.proba(x)) == before).all()


def test_run_picks_lightgbm_when_it_is_clearly_better(features_dir, tmp_path):
    report = mc.run(features_dir, tmp_path / "models")
    assert "Chosen: **LightGBM**" in report
    chosen = joblib.load(tmp_path / "models" / "chosen_model.joblib")
    assert chosen.kind == "lightgbm"
    assert 0 < chosen.threshold < 1
