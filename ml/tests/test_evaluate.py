"""Tests for STY-80 evaluation and model card. Synthetic data, made-up example.* URLs only."""

import json

import joblib
import numpy as np
import pandas as pd
import pytest

from sentry_ml import evaluate as ev
from sentry_ml import model_choice as mc

FEATURES = ["a", "b"]


def split(n: int, months: list[str], seed: int) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    y = rng.integers(0, 2, n)
    return pd.DataFrame(
        {
            "label": np.where(y == 1, "phish", "benign"),
            "month": rng.choice(months, n),
            "host_in_train": rng.random(n) < 0.3,
            "a": y * 2.0 + rng.normal(0, 1, n),
            "b": rng.normal(0, 1, n),
        }
    )


@pytest.fixture
def setup(tmp_path, monkeypatch):
    train, val, test = (
        split(3000, ["2024-07", "2025-08"], 1),
        split(1500, ["2025-09"], 2),
        split(1500, ["2025-10", "2025-11"], 3),
    )
    for name, df in (("train", train), ("val", val), ("test", test)):
        df.to_csv(tmp_path / f"{name}.csv", index=False)
    (tmp_path / "train.csv.meta.json").write_text(
        json.dumps({"features": FEATURES, "specHash": "abc123def4567890"})
    )
    model = mc.train_lightgbm(train[FEATURES].to_numpy(), mc.labels(train))
    model.fit_calibration(val[FEATURES].to_numpy(), mc.labels(val))
    model.threshold = mc.threshold_at_fpr(mc.labels(val), model.proba(val[FEATURES].to_numpy()))
    joblib.dump(model, tmp_path / "model.joblib")

    rng = np.random.default_rng(4)
    n = 300
    y = np.array([1] * 150 + [0] * 150)
    v1 = pd.DataFrame(
        {
            "row": range(n),
            "id": [f"v1-{i:04d}" for i in range(n)],
            "label": np.where(y == 1, "phish", "benign"),
            "source": ["openphish"] * 150 + ["manual"] * 75 + ["phreshphish"] * 75,
            "slice": ["general"] * 150 + ["hard_benign"] * 75 + ["general"] * 75,
            "brand": [""] * 150 + ["td"] * 10 + [""] * 140,
            "a": y * 2.0 + rng.normal(0, 1, n),
            "b": rng.normal(0, 1, n),
        }
    )
    v1.to_csv(tmp_path / "testset_v1.csv", index=False)
    monkeypatch.setattr(ev, "canadian_brand_ids", lambda: {"td"})
    return tmp_path


def test_refang_round_trips_the_c6_defang():
    assert ev.refang("hxxps://login[.]example[.]com/a?x=1") == "https://login.example.com/a?x=1"
    assert ev.refang("hxxp://192[.]0[.]2[.]1/") == "http://192.0.2.1/"


def test_precision_depends_on_the_base_rate():
    # catches 60%, 1% false alarms
    assert ev.precision_at(0.5, 0.6, 0.01) == pytest.approx(0.30 / 0.305)
    assert ev.precision_at(0.01, 0.6, 0.01) == pytest.approx(0.006 / (0.006 + 0.0099))
    assert np.isnan(ev.precision_at(0.1, 0.0, 0.0))


def test_model_card_has_every_required_part(setup):
    meta = {"kept": 300, "droppedUnparseable": 2}
    card = ev.run(setup, setup / "model.joblib", setup / "testset_v1.csv", meta)
    for text in [
        "| ROC-AUC |",
        "Detection at 1% false alarms",
        "Detection at 0.1% false alarms",
        "Precision when 1% of URLs are phishing",
        "Precision when 10% of URLs are phishing",
        "Precision when 50% of URLs are phishing",
        "| 2025-10 |",
        "| 2025-11 |",
        "Fresh OpenPhish phishing",
        "Canadian slice phishing | 0 | detection not measurable",
        "Benign pages of Canadian brands | 10 |",
        "No benign IP-address URLs in training",
        "Uneven monthly phishing share",
        "spec hash `abc123def456`",
        "PhreshPhish train, 2024-07 to 2025-08",
    ]:
        assert text in card, text
    assert "example" not in card
