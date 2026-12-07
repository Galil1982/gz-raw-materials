"""Offline tests: pipeline logic with mocked sources (no network). Run: python tests/test_offline.py"""
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fetch  # noqa: E402

idx = pd.bdate_range("2019-01-01", pd.Timestamp.now().normalize())
rng = np.random.default_rng(1)


def fake(level):
    return pd.Series(level * np.exp(np.cumsum(rng.normal(0, 0.01, len(idx)))), index=idx)


FAKE = {"lme_cu_3m": fake(9000), "lme_cu_cash": fake(8950), "lme_zn_3m": fake(2700), "lme_zn_cash": fake(2690),
        "comex_hg": fake(4), "usd_cny": fake(7), "usd_twd": fake(31), "jintian": fake(8)}


def run():
    tmp = Path(tempfile.mkdtemp())
    fetch.DATA = tmp / "data"
    fetch.ROOT = tmp
    def src(cfg):
        if cfg["id"] == "dce_pp":
            raise ConnectionError("simulated outage")
        return FAKE[cfg["id"]]
    fetch.SOURCES = {k: src for k in ("westmetall", "yahoo", "akshare")}
    fetch.src_fred = lambda sid: FAKE["usd_twd"]
    fetch.src_ecb_cross = lambda ccy: FAKE["usd_cny"] * 1.0005
    fetch.load = lambda sid, _l=fetch.load: _l(sid)
    fetch.main()
    # 1. failed source reported, others OK
    rep = (tmp / "data_report.md").read_text(encoding="utf-8")
    assert "simulated outage" in rep
    # 2. inverse direction
    cny = pd.read_csv(tmp / "data" / "cny_usd.csv")
    assert abs(cny["value"].iloc[-1] - 1 / FAKE["usd_cny"].iloc[-1]) < 1e-6
    # 3. brass formula 60/40
    b = pd.read_csv(tmp / "data" / "brass_idx.csv")["value"].iloc[-1]
    exp = 0.6 * FAKE["lme_cu_3m"].iloc[-1] + 0.4 * FAKE["lme_zn_3m"].iloc[-1]
    assert abs(b - exp) < 1e-3
    # 4. lb -> t
    t = pd.read_csv(tmp / "data" / "comex_hg_t.csv")["value"].iloc[-1]
    assert abs(t - FAKE["comex_hg"].iloc[-1] * 2204.62262) < 1e-2
    # 5. failure keeps old data: write PP history, fail again, history must remain
    pd.DataFrame({"date": ["2024-01-02"], "value": [7500.0]}).to_csv(tmp / "data" / "dce_pp.csv", index=False)
    fetch.main()
    assert len(pd.read_csv(tmp / "data" / "dce_pp.csv")) == 1
    # 6. westmetall parser on sample layout
    html = """<table><tr><th>date</th><th>LME Copper Cash-Settlement</th><th>LME Copper 3-month</th><th>stock</th></tr>
    <tr><td>05. December 2025</td><td>11,500.00</td><td>11,600.50</td><td>100</td></tr>
    <tr><td>04. December 2025</td><td>11,400.00</td><td>11,500.00</td><td>100</td></tr></table>"""
    df = fetch.parse_westmetall(html)
    assert df.loc["2025-12-05", "3m"] == 11600.5 and df.loc["2025-12-04", "cash"] == 11400
    print((tmp / "data_report.md").read_text(encoding="utf-8")[:1500])
    shutil.rmtree(tmp)
    print("ALL OFFLINE TESTS PASSED")


if __name__ == "__main__":
    run()
