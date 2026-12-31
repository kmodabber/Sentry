"""Tests for the test set v1 builder (STY-92). Made-up example.* URLs only."""

import csv

import pandas as pd
import pytest

from sentry_ml import build_testset as bt
from sentry_ml import testset as c6

BRANDS = [
    {
        "id": "interac",
        "domains": ["interac.ca"],
        "keywords": ["interac", "etransfer"],
        "country": "CA",
    },
    {"id": "paypal", "domains": ["paypal.com"], "keywords": ["paypal"], "country": "US"},
]


@pytest.fixture
def inputs(tmp_path, monkeypatch):
    monkeypatch.setattr(bt, "load_brands", lambda path=None: BRANDS)
    monkeypatch.setattr(bt, "N_PHISH", 20)
    monkeypatch.setattr(bt, "N_HARD", 5)
    monkeypatch.setattr(bt, "N_PHRESH", 5)

    op = tmp_path / "op.csv"
    rows = []
    for d in range(15):  # 15 domains x 4 URLs, half before the cut-off
        for k in range(4):
            seen = "2026-11-10T00:00:00+00:00" if k == 0 else "2026-11-20T00:00:00+00:00"
            host = f"h{d}.example.com" if d != 0 else "interac-etransfer.example.com"
            rows.append(
                {
                    "url_defanged": bt.defang(f"https://{host}/p{k}"),
                    "domain": host,
                    "first_seen_utc": seen,
                    "source": "openphish",
                }
            )
    pd.DataFrame(rows).to_csv(op, index=False)

    hard = tmp_path / "hard.csv"
    with hard.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["url", "category", "brand_hint", "check"])
        for i in range(5):
            w.writerow([f"https://bank{i}.example.ca/login", "ca_bank", "", ""])

    pq = tmp_path / "test.parquet"
    pd.DataFrame(
        {
            "url": [f"https://site{i}.example.org/a" for i in range(10)]
            + ["https://example.net/r?next=https://example.com"],
            "label": ["benign"] * 10 + ["benign"],
            "date": ["2025-10-01"] * 11,
        }
    ).to_parquet(pq)
    return [op], hard, pq


def test_builds_a_valid_c6_file(inputs):
    df = bt.build(*inputs, "2026-11-30")
    assert len(df) == 30
    rows = df.astype(str).to_dict("records")
    assert c6.validate_rows(c6.COLUMNS, rows, {"interac", "paypal"}) == []


def test_phishing_is_fresh_and_capped(inputs):
    df = bt.build(*inputs, "2026-11-30")
    phish = df[df["label"] == "phish"]
    assert (phish["collected_on"] >= "2026-11-16").all()
    hosts = phish["url_defanged"].map(c6.defanged_host)
    assert hosts.value_counts().max() <= 3


def test_slices_and_brands(inputs):
    df = bt.build(*inputs, "2026-11-30")
    assert set(df.loc[df["source"] == "manual", "slice"]) == {"hard_benign"}
    interac = df[df["url_defanged"].str.contains("interac")]
    assert (interac["brand"] == "interac").all()
    assert (interac["slice"] == "canada").all()


def test_skips_benign_with_a_live_link_inside(inputs):
    df = bt.build(*inputs, "2026-11-30")
    assert not df["url_defanged"].str.contains("https://", regex=False).any()


def test_same_inputs_same_file(inputs):
    a = bt.build(*inputs, "2026-11-30")
    b = bt.build(*inputs, "2026-11-30")
    pd.testing.assert_frame_equal(a, b)


def test_too_few_fresh_phishing_fails_loudly(inputs, monkeypatch):
    monkeypatch.setattr(bt, "N_PHISH", 1000)
    with pytest.raises(ValueError, match="only"):
        bt.build(*inputs, "2026-11-30")


def test_brand_matching_uses_whole_words_and_exact_domains():
    brands = [
        {"id": "td", "domains": ["td.com"], "keywords": ["td"], "country": "CA"},
        {"id": "interac", "domains": ["interac.ca"], "keywords": ["etransfer"], "country": "CA"},
    ]
    assert bt.match_brand(bt.defang("https://easyweb.td.com/"), brands)["id"] == "td"
    assert bt.match_brand(bt.defang("https://td-secure.example.com/login"), brands)["id"] == "td"
    assert bt.match_brand(bt.defang("https://example-ltd.com/std/htdocs"), brands) is None
    # long names match inside words: "notinterac" names Interac (typical of phishing hosts)
    assert bt.match_brand(bt.defang("https://notinterac.ca/"), brands)["id"] == "interac"
    assert bt.match_brand(bt.defang("https://pay.example.com/etransfer"), brands)["id"] == "interac"


def test_long_keywords_match_inside_words_and_across_dashes():
    brands = [
        {"id": "interac", "domains": ["interac.ca"], "keywords": ["e-transfer"], "country": "CA"},
        {"id": "canadapost", "domains": [], "keywords": ["canadapost"], "country": "CA"},
    ]
    for url in [
        "https://secure-etransfers.example.com/",
        "https://example.com/e-transfer/deposit",
        "https://myinterac-deposit.example.com/",
    ]:
        assert bt.match_brand(bt.defang(url), brands)["id"] == "interac"
    assert (
        bt.match_brand(bt.defang("https://mycanadapost.example.com/"), brands)["id"] == "canadapost"
    )
