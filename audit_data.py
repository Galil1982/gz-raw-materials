"""Read back a stage 1 export independently. Run: python audit_data.py data"""
import argparse
import csv
import json
from datetime import date, datetime, timezone
from decimal import Decimal as D
from pathlib import Path

IDS = set("""lme_cu_cash lme_cu_3m lme_zn_cash lme_zn_3m comex_hg dce_pp
             usd_cny usd_twd jtgroup cny_usd twd_usd comex_hg_t brass_idx""".split())
FIELDS = ["date", "value", "source"]
# Independent source observations, 2 January 2019:
# https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Cu_cash&year=2019
# https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Zn_cash&year=2019
# https://fred.stlouisfed.org/data/DEXCHUS and https://fred.stlouisfed.org/data/DEXTAUS
ANCHORS = {"lme_cu_cash": "5839", "lme_cu_3m": "5862", "lme_zn_cash": "2462",
           "lme_zn_3m": "2396", "usd_cny": "6.8597", "usd_twd": "30.7800"}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def unique_keys(pairs):
    obj = dict(pairs)
    check(len(obj) == len(pairs), "duplicate JSON key")
    return obj


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"), parse_float=D,
                      parse_int=D, object_pairs_hook=unique_keys)


def read_series(folder, name, meta, today):
    doc = read_json(folder / f"{name}.json")
    check(doc["id"] == name and isinstance(doc["unit"], str) and doc["unit"].strip(),
          f"{name}: incorrect id or missing unit")
    rows = doc["rows"]
    with (folder / f"{name}.csv").open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        check(reader.fieldnames == FIELDS, f"{name}: incorrect CSV header")
        records = list(reader)
    check(isinstance(rows, list) and 0 < len(records) == len(rows),
          f"{name}: empty series or different CSV/JSON row counts")
    prices = {}
    previous = ""
    for i, (row, record) in enumerate(zip(rows, records), 1):
        label = f"{name} row {i}"
        day, value, source = (row[key] for key in FIELDS)
        check(date.fromisoformat(day).isoformat() == day and
              "2019-01-01" <= day <= today and day > previous, f"{label}: date {day}")
        check(isinstance(value, D) and value.is_finite() and value > 0,
              f"{label}: invalid price")
        check(isinstance(source, str) and source.strip(), f"{label}: missing source")
        check(None not in record and day == record["date"] and value == D(record["value"])
              and source == record["source"], f"{label}: CSV/JSON mismatch")
        if name in ("usd_cny", "usd_twd"):
            provider = source.lower()
            check(("fred" in provider and "yahoo" not in provider) or
                  (i == len(rows) and "yahoo" in provider), f"{label}: FX source {source}")
        prices[day] = value
        previous = day
    check(meta["status"] == "OK" and meta["rows"] == len(rows)
          and meta["first"] == rows[0]["date"] and meta["last"] == previous
          and meta["last_value"] == prices[previous], f"{name}: latest.json mismatch")
    if name in ANCHORS:
        check(prices.get("2019-01-02") == D(ANCHORS[name]), f"{name}: 2019 anchor failed")
    return prices


def verify_formula(data, target, formula, *inputs):
    actual = data[target]
    common = set.intersection(*(set(data[key]) for key in inputs))
    check(actual.keys() == common, f"{target}: unexpected or missing dates")
    for day, value in actual.items():
        expected = formula(*(data[key][day] for key in inputs))
        tolerance = max(D("1e-8"), abs(expected) * D("1e-11"))
        check(abs(value - expected) <= tolerance,
              f"{target} {day}: expected {expected}, got {value}")
    print(f"OK {target}: formula and dates checked on {len(actual)} rows")


def audit(folder):
    today = datetime.now(timezone.utc).date().isoformat()
    summary = read_json(folder / "latest.json")["series"]
    check(set(summary) == IDS, f"latest.json: unexpected/missing ids {set(summary) ^ IDS}")
    for extension, expected in [("csv", IDS), ("json", IDS | {"latest"})]:
        found = {path.stem for path in folder.glob(f"*.{extension}")}
        check(found == expected, f"{extension}: unexpected/missing files {found ^ expected}")
    data = {key: read_series(folder, key, summary[key], today) for key in sorted(IDS)}
    print(f"OK {len(data)} series: {sum(map(len, data.values()))} CSV/JSON rows,"
          f" latest.json, FX provenance and {len(ANCHORS)} source anchors")
    verify_formula(data, "cny_usd", lambda x: 1 / x, "usd_cny")
    verify_formula(data, "twd_usd", lambda x: 1 / x, "usd_twd")
    verify_formula(data, "comex_hg_t", lambda x: x * D("2204.62"), "comex_hg")
    verify_formula(data, "brass_idx", lambda cu, zn: D("0.6") * cu + D("0.4") * zn,
                   "lme_cu_cash", "lme_zn_cash")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    audit(parser.parse_args().data)
