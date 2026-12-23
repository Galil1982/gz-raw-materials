"""Stage 1. Rebuild the complete time series and publish only a verified set."""
from __future__ import annotations

import csv
import io
import json
import math
import os
import re
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

from lxml import html
from requests.exceptions import ConnectionError, RequestException, Timeout

ROOT = Path(__file__).resolve().parent
CFG = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
START = date.fromisoformat(CFG["start_date"])
TODAY = datetime.now(timezone.utc).date()
LISTED = date(2020, 4, 22)  # SSE 601609
ONE = timedelta(days=1)
WEST = "https://www.westmetall.com/en/markdaten.php?action=table&field={}&year={}"
FRED = "https://fred.stlouisfed.org/data/"
FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXCHUS,DEXTAUS&cosd=2019-01-01"
EXPECTED = {"lme_cu_cash", "lme_cu_3m", "lme_zn_cash", "lme_zn_3m", "comex_hg",
            "comex_hg_t", "dce_pp", "jtgroup", "usd_cny", "usd_twd", "cny_usd",
            "twd_usd", "brass_idx"}


def private_price(name):
    return name.startswith("lme_") or name == "brass_idx"


def download(url):
    import requests
    r = requests.get(url, timeout=(10, 45))
    r.raise_for_status()
    return r.content.decode("utf-8-sig")


def normalize(records):
    """No date guessing, forward filling, averaging duplicates or dropping bad prices."""
    out = {}
    for key, raw in records:
        d = date.fromisoformat(str(key))
        if d < START:
            continue
        if d > TODAY or d in out:
            raise ValueError(f"future or duplicate observation: {d}")
        value = float(raw)
        if not math.isfinite(value) or value <= 0:
            raise ValueError(f"invalid observation {d}: {raw!r}")
        out[d] = value
    if not out:
        raise ValueError("no observations in requested range")
    return dict(sorted(out.items()))


def weekdays(first, last):
    return [first + i * ONE for i in range((last - first).days + 1)
            if (first + i * ONE).weekday() < 5]


def parse_westmetall(page, field, year):
    metal = {"LME_Cu_cash": "Copper", "LME_Zn_cash": "Zinc"}[field]
    labels = {"cash": f"LME {metal} Cash-Settlement", "3m": f"LME {metal} 3-month"}
    records = {k: [] for k in labels}
    for table in html.fromstring(page).xpath("//table"):
        cols = None
        for tr in table.xpath("./tr|./thead/tr|./tbody/tr"):
            cells = [" ".join(t.text_content().split()) for t in tr.xpath("./td|./th")]
            if not cells:
                continue
            if cells[0].lower() == "date":
                cols = {k: cells.index(label) for k, label in labels.items()} if all(
                    label in cells for label in labels.values()) else None
                continue
            if cols is None or not any(cells):
                continue
            day = datetime.strptime(cells[0], "%d. %B %Y").date()
            if day.year != year:
                raise ValueError(f"{field} unexpected year for {day}")
            for k, pos in cols.items():
                if not re.fullmatch(r"(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?", cells[pos]):
                    raise ValueError(f"invalid {field} {day} {k} {cells[pos]!r}")
                records[k].append((day, cells[pos].replace(",", "")))
    return {k: normalize(rows) for k, rows in records.items()}


@lru_cache(maxsize=2)
def westmetall(field):
    combined = {"cash": {}, "3m": {}}
    for year in range(START.year, TODAY.year + 1):
        try:
            pair = parse_westmetall(download(WEST.format(field, year)), field, year)
        except Exception as e:
            raise ValueError(f"Westmetall {field} {year}: {e}") from e
        for col in combined:
            combined[col].update(pair[col])
        print(f"Westmetall {field} {year}: Cash-Settlement / 3-month, {len(pair['cash'])} rows")
    return combined


def parse_fred_table(page, code):
    if code not in page:
        raise ValueError(f"missing FRED series ID: {code}")
    # Long FRED tables use compact records after the initial HTML rows.
    rows = re.findall(r"#(\d{4}-\d\d-\d\d)\|[ \t]*([^\s<]+)", page)
    for tr in html.fromstring(page).xpath("//tr"):
        cols = [c.text_content().strip() for c in tr.xpath("./td|./th")]
        if len(cols) == 2 and re.fullmatch(r"\d{4}-\d\d-\d\d", cols[0]):
            rows.append(tuple(cols))
    return normalize((k, v) for k, v in rows if v != ".")


def parse_fred_csv(page):
    reader = csv.DictReader(io.StringIO(page))
    if reader.fieldnames != ["observation_date", "DEXCHUS", "DEXTAUS"]:
        raise ValueError(f"FRED: unexpected headers {reader.fieldnames}")
    rows = list(reader)
    return {code: normalize((row["observation_date"], row[code]) for row in rows
                            if row[code] not in ("", ".")) for code in reader.fieldnames[1:]}


class FredDownloadUnavailable(str):
    """A failed HTTP request, distinct from a downloaded but invalid publication."""


@lru_cache(maxsize=1)
def fred_publication():
    """One request for each distinct public representation, no alternative provider."""
    paths = {"DEXCHUS": FRED + "DEXCHUS", "DEXTAUS": FRED + "DEXTAUS", "csv": FRED_CSV}
    published = {}
    with ThreadPoolExecutor(max_workers=3) as executor:
        tasks = {k: executor.submit(download, url) for k, url in paths.items()}
        for code, task in tasks.items():
            try:
                page = task.result()
                published[code] = parse_fred_csv(page) if code == "csv" else parse_fred_table(page, code)
                print(f"FRED {code} parsed: {len(page)} characters")
            except RequestException as exc:
                published[code] = FredDownloadUnavailable(f"{code}: {type(exc).__name__}: {exc}")
                print("FRED", published[code])
            except Exception as exc:
                published[code] = f"{code}: {type(exc).__name__}: {exc}"
                print("FRED", published[code])
    return published


def yahoo(ticker, recent=False):
    import yfinance as yf
    start = TODAY - 21 * ONE if recent else START
    df = yf.download(ticker, start=start.isoformat(), end=(TODAY + ONE).isoformat(),
                     auto_adjust=False, progress=False, threads=False, timeout=45)
    if df is None or df.empty:
        raise ValueError(f"Yahoo {ticker}: empty response")
    closes = df["Close"]
    if closes.ndim == 2:
        closes = closes[ticker]
    return normalize((dt.date(), v) for dt, v in closes.items())


def akshare_pp():
    import akshare as ak
    for attempt in range(2):
        try:
            df = ak.futures_main_sina(symbol="PP0", start_date=START.strftime("%Y%m%d"),
                                      end_date=TODAY.strftime("%Y%m%d"))
            break
        except (Timeout, ConnectionError):
            if attempt:
                raise
            time.sleep(1)
    print("AKShare", ak.__version__, "futures_main_sina(PP0)", list(df.columns))
    return normalize((str(d).split()[0], v) for d, v in zip(df["日期"], df["收盘价"]))


def combine_fx(code, ticker, history, reference, quotes):
    csv_unavailable = isinstance(reference, FredDownloadUnavailable)
    if not history or (not csv_unavailable and history != reference):
        raise ValueError(f"FRED {code}: mismatch between table and CSV")
    if csv_unavailable:
        verification = (f"{len(history)} תצפיות מטבלת FRED שנמשכה בהרצה זו. "
                        f"ההצלבה עם CSV לא זמינה עקב שגיאת הורדה: {reference}.")
        verification_log = f"{len(history)} live FRED table rows; CSV cross-check unavailable: {reference}"
    else:
        verification = f"{len(history)} תצפיות זהות בטבלה ובקובץ CSV."
        verification_log = f"{len(history)} FRED table/CSV matches"
    valid = [d for d in quotes if d.weekday() < 5]
    if not valid:
        raise ValueError(f"Yahoo {ticker}: no weekday quote")
    last = max(valid)
    end = max(history)
    if last < end:
        raise ValueError(f"Yahoo {ticker} ends before FRED: {last} < {end}")
    out = history.copy()
    labels = dict.fromkeys(out, f"FRED {code}")
    if last > end:
        out[last] = quotes[last]
        labels[last] = f"Yahoo {ticker}"
    shared = sorted(set(history) & set(valid))
    if not shared:
        raise ValueError(f"no overlapping FRED/Yahoo dates for {code}")
    diff = max(abs(quotes[d] / history[d] - 1) * 100 for d in shared)
    info = (f"FRED {code} · {verification} תאריך אחרון: {end}. "
            f"Yahoo {ticker} · {last} · {quotes[last]:.6f}. "
            f"נוספה תצפית אחת בלבד אם הייתה מאוחרת יותר. "
            f"בהשוואה של {len(shared)} תאריכים משותפים הסטייה המרבית הייתה {diff:.3f}%. "
            f"דילגנו על {len(quotes)-len(valid)} ציטוטי סוף שבוע של Yahoo.")
    print(f"{code}: {verification_log}; through {end} = {history[end]}, "
          f"Yahoo {ticker} {last} = {quotes[last]:.6f}, {len(shared)} common dates, max diff {diff:.3f}%")
    return out, labels, info


def source_name(c):
    if c.get("source") == "fx":
        return f"FRED {c['fred_id']} + Yahoo {c['ticker']}"
    if c.get("source") == "westmetall":
        return f"Westmetall {c['field']} {c['column']}"
    if c.get("source") == "akshare":
        return "AKShare/Sina futures_main_sina(PP0)"
    if c.get("source") == "yahoo":
        return "Yahoo " + c["ticker"]
    if c["formula"] == "inverse":
        return "1 / " + source_name(next(x for x in CFG["series"] if x["id"] == c["from"]))
    if c["formula"] == "lb_to_t":
        return "Yahoo HG=F × 2204.62"
    return "Westmetall Cash 60% Cu + 40% Zn"


def derive(c, series):
    formula, ref = c["formula"], c["from"]
    if formula == "brass":
        a, b = [series[k][0] for k in ref]
        dates = sorted(a.keys() & b.keys())
        values = normalize((d, 0.6 * a[d] + 0.4 * b[d]) for d in dates)
        return values, dict.fromkeys(values, source_name(c)), f"מספר התאריכים ללא חפיפה {len(a.keys() ^ b.keys())}"
    base, sources, note = series[ref]
    if formula == "inverse":
        return normalize((d, 1 / v) for d, v in base.items()), {d: "1 / " + s for d, s in sources.items()}, note
    if formula == "lb_to_t":
        values = normalize((d, v * 2204.62) for d, v in base.items())
        return values, dict.fromkeys(values, source_name(c)), ""
    raise ValueError(f"unknown formula {formula}")


def collect(c, series):
    if "formula" in c:
        return derive(c, series)
    if c["source"] == "fx":
        code, ticker = c["fred_id"], c["ticker"]
        publication = fred_publication()
        errors = [publication[k] for k in (code, "csv")
                  if isinstance(publication[k], str)
                  and not (k == "csv" and isinstance(publication[k], FredDownloadUnavailable))]
        if errors:
            raise ValueError(" / ".join(errors))
        reference = publication["csv"]
        if not isinstance(reference, FredDownloadUnavailable):
            reference = reference[code]
        return combine_fx(code, ticker, publication[code], reference,
                          yahoo(ticker, True))
    if c["source"] == "westmetall":
        values = westmetall(c["field"])[c["column"]]
    elif c["source"] == "akshare":
        values = akshare_pp()
    elif c["source"] == "yahoo":
        values = yahoo(c["ticker"])
    else:
        raise ValueError("unknown source")
    return values, dict.fromkeys(values, source_name(c)), ""


def inspect(values, start):
    dates = list(values)
    missing = [d.isoformat() for d in weekdays(start, TODAY) if d not in values]
    jumps = []
    for d0, d1 in zip(dates, dates[1:]):
        change = (values[d1] / values[d0] - 1) * 100
        if abs(change) > CFG["max_daily_move_pct"] + 1e-10:
            jumps.append(f"{d0} ({values[d0]:.6f}) → {d1} ({values[d1]:.6f}) · {change:+.3f}%")
    return {"first": str(dates[0]), "last": str(dates[-1]), "last_value": values[dates[-1]],
            "rows": len(values), "missing": missing, "jumps": jumps}


def check_coverage(values, start):
    if not values or min(values) < start:
        raise ValueError("empty history or observation before listing")
    # Broad completeness check, independent of real holiday calendars.
    for year in range(start.year, TODAY.year + 1):
        first, last = max(start, date(year, 1, 1)), min(TODAY, date(year, 12, 31))
        days = set(weekdays(first, last))
        if len(days) >= 20 and len(days.intersection(values)) < len(days) * 0.8:
            raise ValueError(f"insufficient history in {year}: <80% of weekdays")
    if any((b-a).days > 20 for a, b in zip([start, *values], [*values, TODAY])):
        raise ValueError("gap longer than 20 calendar days")


def write_json(path, doc):
    path.write_text(json.dumps(doc, ensure_ascii=False, allow_nan=False, indent=1) + "\n",
                    encoding="utf-8")


def utc_stamp():
    """Collection/check time, never a market quote's time of day."""
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def export(folder, series, results, now):
    folder.mkdir(exist_ok=True)
    meta = {}
    for key, (values, sources, _) in series.items():
        r = results[key]
        rows = [dict(date=str(d), value=v, source=sources[d]) for d, v in values.items()]
        meta[key] = {k: v for k, v in r.items() if k not in ("jumps", "missing", "note")}
        write_json(folder / f"{key}.json", dict(id=key, unit=r["unit"], rows=rows))
        with (folder / f"{key}.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=["date", "value", "source"], lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
    write_json(folder / "latest.json", dict(updated_at=now, series=meta))


def report(results, now, failure, root):
    ok = sum(x["status"] == "OK" for x in results.values())
    lines = ["# שלב 1 - בדיקת נתוני שוק", "", f"הרצה ב־{now} · עברו {ok} מתוך {len(results)} סדרות, כולל שני שערי מקור לחישוב.",
             "", f"**כשל בהרצה. הנתונים לא הוחלפו.** {failure}" if failure else
             "**האיסוף ובדיקת הקבצים עברו בהצלחה.** תאריכים ללא נתון וקפיצות מפורטים בהמשך.",
             "", "הטווח מתחיל ב־01.01.2019. עבור מניית Jintian הבדיקה מתחילה ב־22.04.2020. "
             "נספרים כל ימי שני עד שישי ללא תצפית עד יום ההרצה, כולל חגים וימי פרסום שטרם הגיעו. "
             "לא כל תאריך ברשימה הוא יום מסחר חסר. לא נוספו מחירים לימי חוסר.",
             "", "קפיצה היא שינוי מוחלט מעל 15% בין שתי תצפיות עוקבות. שני התאריכים מוצגים. "
             "בדיקת כיסוי מסמנת כשל בפער מעל 20 ימים קלנדריים או בכיסוי נמוך מ־80% מימי החול בשנה עם לפחות 20 ימי חול.",
             "", "במטבעות נמשכת טבלת FRED מחדש ונבדקת התאמתה לקובץ CSV כאשר הורדתו זמינה. "
             "כשל בהורדת CSV בלבד מאפשר שימוש בטבלה התקינה, עם תיעוד מפורש בהמשך. "
             "תוכן לא תקין או אי־התאמה בין שתי הצורות עוצרים את הפרסום. "
             "לכל שער מחושב נשמר מקור השער המקורי. Yahoo מספק לכל היותר את התצפית האחרונה מיום חול. "
             "הציטוט עשוי להשתנות במהלך היום. נקודות הדגימה של Yahoo ושל FRED עשויות להיות שונות.",
             "", "| מדד | יחידה | מקור | מצב | שורות | תאריך ראשון | תאריך אחרון | ערך אחרון | ימים ללא נתון | קפיצות |",
             "|---|---|---|---|---:|---|---|---:|---:|---:|"]
    for code, r in results.items():
        stats = ([str(r["rows"]), r["first"], r["last"], f'{r["last_value"]:.8f}'.rstrip("0").rstrip("."),
                  str(len(r["missing"])), str(len(r["jumps"]))] if "rows" in r
                 else ["0", "—", "—", "—", "לא נבדק", "לא נבדק"])
        if private_price(code) and "rows" in r:
            stats[3] = "בתצוגה האישית"
        lines.append("| " + " | ".join([r["name"], r["unit"], r["source"],
                     "הצלחה" if r["status"] == "OK" else "כשל", *stats]) + " |")
    for key, r in results.items():
        lines += ["", f'## {r["name"]} ({key})', ""]
        if r.get("error"):
            lines += ["שגיאת איסוף או בדיקה", "", "```text", r["error"], "```", ""]
        if "rows" not in r:
            continue
        lines += [f'מקור התצפית האחרונה · {r["last_source"]}', ""]
        if r.get("note"):
            lines += [r["note"], ""]
        lines += ["**קפיצות מעל 15%**", ""] + (["- " + (j.split(" (")[0] + " · " + j.split(" · ")[-1] if private_price(key) else j) for j in r["jumps"]] or ["אין"])
        lines += ["", f'<details><summary>כל ימי החול ללא נתון ({len(r["missing"])})</summary>', ""]
        for year in range(START.year, TODAY.year + 1):
            days = [d for d in r["missing"] if d.startswith(str(year))]
            if days:
                lines += [f'- **{year}** · ' + ", ".join(days)]
        lines += ["", "</details>"]
    lines += ["", "## מקורות לבדיקה", "",
              "- [FRED DEXCHUS](https://fred.stlouisfed.org/data/DEXCHUS) · [FRED DEXTAUS](https://fred.stlouisfed.org/data/DEXTAUS) · Board of Governors of the Federal Reserve System, H.10.",
              f"- [נחושת]({WEST.format('LME_Cu_cash', TODAY.year)}) · [אבץ]({WEST.format('LME_Zn_cash', TODAY.year)}) · Westmetall.",
              "- [תיעוד AKShare](https://akshare.akfamily.xyz/data/futures/futures.html) · PP0 · 日期 / 收盘价.",
              "- Yahoo Finance דרך yfinance · Close ללא התאמות · HG=F, 601609.SS, CNY=X, TWD=X."]
    (root / "data_report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main(root=ROOT):
    from audit_data import audit
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    print(f"STAGE 1 | {now} | full history from {START} | run {os.getenv('GITHUB_RUN_ID', 'local')}")
    results, series = {}, {}
    items = CFG["series"] + CFG["derived"]
    if len(items) != len(EXPECTED) or {c["id"] for c in items} != EXPECTED:
        raise ValueError("unexpected series configuration")
    for c in items:
        sid = c["id"]
        start = LISTED if sid == "jtgroup" else START
        r = results[sid] = dict(name=c["name_he"], source=source_name(c), unit=c["unit"],
                                symbol=c.get("symbol", sid), internal=c.get("internal", False))
        try:
            if "formula" in c:
                inputs = c["from"] if isinstance(c["from"], list) else [c["from"]]
                unavailable = [s for s in inputs if s not in series]
                if unavailable:
                    raise ValueError(f"missing input: {unavailable}")
            values, labels, note = collect(c, series)
            r.update(**inspect(values, start), last_source=labels[max(values)], note=note)
            check_coverage(values, start)
            # A derived price cannot be fresher than its least recently collected input.
            r["collected_at"] = (min(results[key]["collected_at"] for key in inputs)
                                 if "formula" in c else utc_stamp())
            series[sid] = values, labels, note
            r["status"] = "OK"
            print(f"OK {sid:14s} n={len(values)} {min(values)}..{max(values)} "
                  f"weekday_gaps={len(r['missing'])} jumps={len(r['jumps'])}")
        except Exception as exc:
            reason = str(exc) if not private_price(sid) else "source, dates or value failed validation"
            r.update(status="FAILED", error=f"{type(exc).__name__}: {reason}")
            print("FAILED", sid, r["error"])
    failed = [key for key, r in results.items() if r["status"] != "OK"]
    failure = ", ".join(failed)
    if not failure:
        try:
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                folder = Path(tmp) / "data"
                export(folder, series, results, now)
                audit(folder)
                output = root / "data"
                output.mkdir(exist_ok=True)
                for path in sorted(folder.iterdir()):
                    path.replace(output / path.name)
        except Exception as exc:
            failure = f"export audit: {type(exc).__name__}: {exc}"
            print("FAILED", failure)
    report(results, now, failure, root)
    print(f"STAGE 1: {len(series)}/{len(items)} series | " + ("FAILED" if failure else "PASS"))
    return int(bool(failure))


if __name__ == "__main__":
    fred_publication()
    sys.exit(main())


