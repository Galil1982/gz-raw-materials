"""Eurostat manufacturing labour cost index, quarterly, nominal (2020=100).

National-currency *hourly* cost, including employer contributions and taxes
net of subsidies. Calendar adjusted, seasonality retained. No conversion,
per-unit productivity correction, gap filling or stitching of euro areas here.
"""
from datetime import date
import math
import re
from urllib.parse import urlencode

FILTERS = {
    "freq": "Q", "unit": "I20", "nace_r2": "C", "s_adj": "CA", "lcstruct": "D1_D4_MD5"
}
API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/lc_lci_r2_q"
URL = API + "?" + urlencode(dict(lang="en", **FILTERS, sinceTimePeriod="2019-Q1"))
# Use fixed-composition euro areas only. Different series cannot be concatenated.
COUNTRIES = {s: s.lower() for s in
             "AT BE BG HR CY CZ DK EE FI FR DE HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split()}
COUNTRIES.update(EL="gr", EU27_2020="eu", EA20="ea20")


def _index(dim, size):
    idx = dim["category"]["index"]
    if isinstance(idx, list):
        idx = {s: i for i, s in enumerate(idx)}
    if not isinstance(idx, dict) or sorted(idx.values()) != list(range(size)):
        raise ValueError("Eurostat invalid or repeated category position")
    return idx


def _at(values, n):
    return values[n] if isinstance(values, list) else values.get(str(n))


def parse(payload, today=None):
    today = today or date.today()
    current = f"{today.year}-Q{(today.month-1)//3+1}"
    dims, sizes = payload["id"], payload["size"]
    allowed = set(FILTERS) | {"geo", "time"}
    if (set(dims) != allowed or len(dims) != len(allowed) or len(dims) != len(sizes)
            or not all(isinstance(n, int) and n > 0 for n in sizes)):
        raise ValueError("Eurostat unexpected dimensions")
    axes = {k: _index(payload["dimension"][k], size) for k, size in zip(dims, sizes)}
    for dim, code in FILTERS.items():
        if axes[dim] != {code: 0}:
            raise ValueError(f"Eurostat wrong series filter for {dim}")
    values = payload["value"]
    statuses = payload.get("status") or {}
    length = math.prod(sizes)
    for field in (values, statuses):
        if isinstance(field, list) and len(field) == length:
            continue
        if isinstance(field, dict) and all(k.isdigit() and int(k)<length for k in field):
            continue
        raise ValueError("Eurostat observation layout changed")
    # JSON-stat uses row-major indices, with the last axis varying fastest.
    stride = {d: math.prod(sizes[i+1:]) for i, d in enumerate(dims)}
    periods = sorted(axes["time"].items())
    if not all(re.fullmatch(r"[12]\d{3}-Q[1-4]", t) for t, _ in periods):
        raise ValueError("Eurostat unexpected quarter format")
    result = {}
    for geo, key in COUNTRIES.items():
        if geo not in axes["geo"]:
            continue
        rows = []
        for period, time_index in periods:
            if not "2019-Q1" <= period < current:
                continue
            n = stride["geo"] * axes["geo"][geo] + stride["time"] * time_index
            value = _at(values, n)
            if value is None:
                continue
            if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                print(f"Eurostat excluded {geo} due to invalid index in {period}")
                rows.clear()
                break
            flag = (_at(statuses, n) or "").strip()
            if "c" in flag or "z" in flag:
                continue
            entry = dict(period=period, value=float(value), source=URL + "&geo=" + geo)
            if flag:
                entry["status"] = flag
            rows.append(entry)
        if len(rows) < 2:
            continue
        base = [r["value"] for r in rows if r["period"].startswith("2020-")]
        if len(base)==4 and not 90 <= sum(base)/4 <= 110:
            print(f"Eurostat excluded {geo} due to unexpected 2020 base")
            continue
        result[key] = rows
    if not result:
        raise ValueError("Eurostat contains no available manufacturing series")
    return result


def collect():
    import requests
    response = requests.get(URL, timeout=(10, 40), headers={"Accept": "application/json"})
    response.raise_for_status()
    payload = response.json()
    if payload.get("class") != "dataset" or payload.get("source", "ESTAT") != "ESTAT":
        raise ValueError("Eurostat expected a JSON-stat dataset")
    return parse(payload)
