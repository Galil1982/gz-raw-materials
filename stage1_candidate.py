"""GZ Raw Materials - data collector (stage 1).

Runs in GitHub Actions. Pulls every series from free sources, validates,
merges with existing history, writes data/*.csv + data/latest.json and data_report.md.
A source that fails never deletes existing data; it is reported as failed.
"""
from __future__ import annotations

import io
import numpy as np
import json
import sys
import time
import traceback
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).parent
DATA = ROOT / "stage1-proof-data"
CFG = json.loads((ROOT / "stage1_config.json").read_text(encoding="utf-8"))
START = pd.Timestamp(CFG["start_date"])
UA = {"User-Agent": "Mozilla/5.0 (GZ-Raw-Materials data collector)"}


# ---------- helpers ----------
def retry(fn, tries=3, wait=10):
    last = None
    for i in range(tries):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            last = e
            if i < tries - 1:
                time.sleep(wait * (i + 1))
    raise last


def clean(s: pd.Series) -> pd.Series:
    s = pd.to_numeric(s, errors="coerce")
    s.index = pd.to_datetime(s.index).tz_localize(None).normalize()
    s = s.dropna()
    if (~np.isfinite(s) | (s <= 0)).any():
        raise ValueError("Nonpositive or nonfinite observation")
    if (s.groupby(level=0).nunique() > 1).any():
        raise ValueError("Conflicting duplicate dates")
    if (s.index > pd.Timestamp.now().normalize()).any():
        raise ValueError("Future observation")
    s = s[~s.index.duplicated(keep="last")].sort_index()
    s = s[s.index >= START]
    return s


# ---------- sources ----------
_westmetall_cache: dict[str, pd.DataFrame] = {}


def parse_westmetall(html: str) -> pd.DataFrame:
    """Return DataFrame indexed by date with columns cash, 3m (USD/t)."""
    frames = []
    for t in pd.read_html(io.StringIO(html)):
        cols = [str(c).lower() for c in t.columns]
        date_c = next((c for c in t.columns if "date" in str(c).lower()), t.columns[0])
        cash_c = next((c for c, l in zip(t.columns, cols) if "cash" in l), None)
        m3_c = next((c for c, l in zip(t.columns, cols) if "3-month" in l or "3 month" in l), None)
        if cash_c is None and m3_c is None:
            continue
        d = pd.DataFrame({
            "date": pd.to_datetime(t[date_c].astype(str).str.replace(".", "", regex=False),
                                   format="%d %B %Y", errors="coerce"),
            "cash": t[cash_c] if cash_c is not None else None,
            "3m": t[m3_c] if m3_c is not None else None,
        })
        frames.append(d)
    if not frames:
        raise ValueError("Westmetall: no price tables found in page (layout changed?)")
    df = pd.concat(frames).dropna(subset=["date"]).set_index("date")
    for c in ("cash", "3m"):
        df[c] = pd.to_numeric(df[c].astype(str).str.replace(",", "", regex=False), errors="coerce")
    return df


def src_westmetall(cfg) -> pd.Series:
    raise PermissionError("Westmetall automated collection and public redistribution not verified")
    field = cfg["field"]
    if field not in _westmetall_cache:
        years = range(START.year, datetime.now().year + 1)
        frames, errors = [], []
        for year in years:
            url = f"https://www.westmetall.com/en/markdaten.php?action=table&field={field}&year={year}"
            try:
                html = retry(lambda: get_text(url))
                frame = parse_westmetall(html)
                if frame.empty or not (frame.index.year == year).all():
                    raise ValueError(f"Missing or wrong year {year}")
                frames.append(frame)
            except Exception as e:  # noqa: BLE001
                errors.append(f"{year}: {e}")
            time.sleep(2)
        if errors or not frames:
            raise ValueError("Westmetall incomplete history: " + "; ".join(errors))
        df = pd.concat(frames)
        _westmetall_cache[field] = df[~df.index.duplicated(keep="last")].sort_index()
        if errors:
            print(f"WARNING Westmetall {field} missing years: {errors}")
    return _westmetall_cache[field][cfg["column"]]


def src_yahoo(cfg) -> pd.Series:
    raise PermissionError("Yahoo automated collection and public redistribution not verified")
    import yfinance as yf

    def get():
        df = yf.download(cfg["ticker"], start=CFG["start_date"], progress=False,
                         auto_adjust=False, threads=False)
        if df is None or df.empty:
            raise ValueError(f"Yahoo returned no data for {cfg['ticker']}")
        close = df["Close"]
        if isinstance(close, pd.DataFrame):
            close = close.iloc[:, 0]
        return close
    return retry(get)


def get_text(url):
    response = requests.get(url, headers=UA, timeout=(10, 45))
    response.raise_for_status()
    return response.text


def src_fred(series_id: str) -> pd.Series:
    # FRED is often unreachable from GitHub runners: one short attempt only
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}&cosd={CFG['start_date']}"
    txt = get_text(url)
    df = pd.read_csv(io.StringIO(txt))
    if series_id not in df or df.columns[0] not in ("DATE", "observation_date"):
        raise ValueError(f"Unexpected FRED schema: {list(df.columns)}")
    s = pd.Series(pd.to_numeric(df[series_id], errors="coerce").values,
                  index=pd.to_datetime(df.iloc[:, 0]))
    return s


def src_ecb_cross(ccy: str) -> pd.Series:
    """ECB reference rates: units of `ccy` per 1 USD, via EUR cross."""
    url = ("https://data-api.ecb.europa.eu/service/data/EXR/D.USD+" + ccy +
           f".EUR.SP00.A?startPeriod={CFG['start_date']}&format=csvdata")
    txt = retry(lambda: requests.get(url, headers=UA, timeout=(10, 60)).text, tries=2, wait=10)
    df = pd.read_csv(io.StringIO(txt))
    w = df.pivot_table(index="TIME_PERIOD", columns="CURRENCY", values="OBS_VALUE")
    s = w[ccy] / w["USD"]
    s.index = pd.to_datetime(s.index)
    return s


def src_akshare(cfg) -> pd.Series:
    raise PermissionError("Sina automated collection and public redistribution not verified")
    import akshare as ak
    end = datetime.now().strftime("%Y%m%d")

    def get():
        df = ak.futures_main_sina(symbol=cfg["symbol_src"], start_date="20190101", end_date=end)
        if df is None or df.empty:
            raise ValueError(f"AKShare returned no data for {cfg['symbol_src']}")
        date_c = next(c for c in df.columns if str(c) in ("日期", "date"))
        close_c = next(c for c in df.columns if str(c) in ("收盘价", "收盘", "close"))
        return pd.Series(df[close_c].values, index=pd.to_datetime(df[date_c]))
    return retry(get)


def src_fx(cfg):
    history = clean(src_fred(cfg["fred_id"]))
    if history.empty:
        raise ValueError("Empty FRED history")
    history.to_csv(DATA / (cfg["fred_id"] + "_history.csv"), header=["value"], index_label="date")
    history.rename("value").rename_axis("date").reset_index().to_json(DATA / (cfg["fred_id"] + "_history.json"), orient="records", date_format="iso")
    print(f"FRED {cfg['fred_id']}: {len(history)} rows {history.index[0].date()} to {history.index[-1].date()}", flush=True)
    latest = clean(src_yahoo(cfg))
    if latest.empty:
        raise ValueError("Empty Yahoo latest observation")
    if latest.index[-1] > history.index[-1]:
        history = pd.concat([history, latest.iloc[-1:]])
    return history

SOURCES = {"westmetall": src_westmetall, "yahoo": src_yahoo, "akshare": src_akshare, "fx": src_fx}


# ---------- validation ----------
def validate(s: pd.Series) -> dict:
    out = {"rows": int(len(s))}
    if s.empty:
        return out
    out["first"] = s.index[0].strftime("%Y-%m-%d")
    out["last"] = s.index[-1].strftime("%Y-%m-%d")
    out["last_value"] = float(s.iloc[-1])
    gaps = s.index.to_series().diff().dt.days
    big = gaps[gaps > 6]
    expected = pd.bdate_range(START, pd.Timestamp.now().normalize())
    out["missing_weekdays"] = [str(d.date()) for d in expected.difference(s.index)]
    out["gaps_over_6_days"] = [f"{(d - pd.Timedelta(days=int(g))).date()} → {d.date()}" for d, g in big.items()]
    moves = s.pct_change().abs() * 100
    jumps = moves[moves > CFG["max_daily_move_pct"]]
    out["jumps"] = [f"{d.date()}: {m:.1f}%" for d, m in jumps.items()]
    age = (pd.Timestamp.now().normalize() - s.index[-1]).days
    out["age_days"] = int(age)
    out["stale"] = age > CFG["stale_after_days"]
    out["covers_start"] = s.index[0] <= START + pd.Timedelta(days=10)
    return out


def cross_check(s: pd.Series, check: str) -> str:
    kind, code = check.split(":")
    label = {"ecb": "ECB", "fred": "FRED"}[kind] + " " + code
    try:
        f = clean(src_ecb_cross(code) if kind == "ecb" else src_fred(code))
        both = pd.concat([s, f], axis=1, join="inner").dropna()
        if both.empty:
            return f"{label}: אין תאריכים משותפים"
        diff = ((both.iloc[:, 0] / both.iloc[:, 1] - 1).abs() * 100)
        return (f"{label}: {len(both)} תאריכים משותפים, סטייה חציונית {diff.median():.3f}%, "
                f"מקסימלית {diff.max():.2f}%")
    except Exception as e:  # noqa: BLE001
        return f"{label}: בדיקה נכשלה ({e.__class__.__name__}: {e})"


# ---------- storage ----------
def load(sid: str) -> pd.Series:
    p = DATA / f"{sid}.csv"
    if not p.exists():
        return pd.Series(dtype=float)
    df = pd.read_csv(p, parse_dates=["date"])
    return pd.Series(df["value"].values, index=df["date"])


def save(sid: str, s: pd.Series):
    merged = s.copy()
    pd.DataFrame({"date": merged.index.strftime("%Y-%m-%d"), "value": merged.values.round(6)}) \
        .to_csv(DATA / f"{sid}.csv", index=False)
    return merged


# ---------- main ----------
def main() -> int:
    DATA.mkdir(exist_ok=True)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    results, meta, series = {}, {}, {}

    for cfg in CFG["series"]:
        sid = cfg["id"]
        r = {"name": cfg["name_he"], "symbol": cfg.get("symbol"), "unit": cfg["unit"],
             "source": cfg["source"], "internal": cfg.get("internal", False)}
        try:
            s = clean(SOURCES[cfg["source"]](cfg))
            if s.empty:
                raise ValueError("no rows after cleaning")
            s = save(sid, s)
            r.update(status="OK", **validate(s))
            if cfg.get("check"):
                r["reconciliation"] = cross_check(s, cfg["check"])
        except Exception as e:  # noqa: BLE001
            s = load(sid)
            r.update(status="FAILED", error=f"{e.__class__.__name__}: {e}",
                     trace=traceback.format_exc(limit=3), **validate(s))
        series[sid] = s
        results[sid] = r

    for d in CFG["derived"]:
        sid = d["id"]
        r = {"name": d["name_he"], "symbol": d.get("symbol"), "unit": d["unit"], "source": "calculated"}
        try:
            if d["formula"] == "inverse":
                s = 1 / series[d["from"]]
            elif d["formula"] == "lb_to_t":
                s = series[d["from"]] * 2204.62
            elif d["formula"] == "brass":
                a,b = d["from"]
                s = 0.6 * series[a] + 0.4 * series[b]
            else:
                raise ValueError("Unknown formula")
            deps = d["from"] if isinstance(d["from"], list) else [d["from"]]
            if any(results[k]["status"] != "OK" for k in deps):
                raise ValueError("Dependency failed")
            s = clean(s)
            if s.empty:
                raise ValueError("source series empty")
            pd.DataFrame({"date": s.index.strftime("%Y-%m-%d"), "value": s.values.round(8)}) \
                .to_csv(DATA / f"{sid}.csv", index=False)
            r.update(status="OK", **validate(s))
        except Exception as e:  # noqa: BLE001
            r.update(status="FAILED", error=f"{e.__class__.__name__}: {e}")
        results[sid] = r

    for sid, r in results.items():
        meta[sid] = {k: r.get(k) for k in ("name", "symbol", "internal", "unit", "source", "status", "first", "last",
                                           "last_value", "age_days", "stale", "rows")}
    (DATA / "latest.json").write_text(json.dumps({"updated_at": now, "series": meta},
                                                 ensure_ascii=False, indent=1), encoding="utf-8")
    write_report(results, now)

    ok = sum(1 for r in results.values() if r["status"] == "OK")
    print(f"{ok}/{len(results)} series OK")
    for sid, r in results.items():
        print(f"  {r['status']:6} {sid:12} rows={r.get('rows')} last={r.get('last')} {r.get('error', '')}")
    return 0 if ok == len(results) else 1


def write_report(results: dict, now: str):
    L = [f"# דוח נתונים - GZ Raw Materials", "", f"הרצה: {now}", "",
         "| מדד | מקור | סטטוס | שורות | מתאריך | עד תאריך | ערך אחרון | מכסה מ-2019 | לא עדכני | קפיצות >15% | פערים >6 ימים |",
         "|---|---|---|---|---|---|---|---|---|---|---|"]
    for sid, r in results.items():
        L.append("| {n} | {src} | {st} | {rows} | {f} | {l} | {v} | {c} | {stale} | {j} | {g} |".format(
            n=r["name"], src=r["source"], st="✅" if r["status"] == "OK" else "❌ " + r.get("error", "")[:80],
            rows=r.get("rows", 0), f=r.get("first", "-"), l=r.get("last", "-"),
            v=f"{r['last_value']:,.4f}" if r.get("last_value") is not None else "-",
            c="כן" if r.get("covers_start") else "לא", stale="כן" if r.get("stale") else "לא",
            j=len(r.get("jumps", [])), g=len(r.get("gaps_over_6_days", []))))
    L += ["", "## פירוט"]
    for sid, r in results.items():
        L.append(f"\n### {r['name']} (`{sid}`)")
        if r.get("reconciliation"):
            L.append(f"- השוואה למקור בלתי תלוי: {r['reconciliation']}")
        for k, title in (("jumps", "קפיצות חריגות"), ("gaps_over_6_days", "פערים בנתונים")):
            if r.get(k):
                L.append(f"- {title}: " + "; ".join(r[k][:15]) + (" ..." if len(r[k]) > 15 else ""))
        L.append("- Missing weekdays (candidates, not verified trading holidays): " + ", ".join(r.get("missing_weekdays", [])))
        if r.get("error"):
            L.append("- Error: " + r["error"])
        if r.get("trace"):
            L.append("```\n" + r["trace"] + "\n```")
    (ROOT / "stage1_candidate_report.md").write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
