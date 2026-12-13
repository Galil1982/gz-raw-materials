"""Monthly USD per local unit, derived from ECB reference rates.

Each day uses two observations from a single ECB row, then months average
the unrounded crosses. Only completed TARGET months are published. A quarter
or year must weight these averages by their 'days' counts.
"""
from collections import defaultdict
import csv
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from functools import lru_cache
import io
import re
from urllib.parse import urlsplit
from zipfile import ZipFile

from dateutil.easter import easter


URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip"
SOURCE = URL
START = date(2019, 1, 1)
LIMIT = 12 * 1024**2
CURRENCIES = tuple("EUR ILS CZK DKK HUF PLN RON SEK CHF GBP ISK NOK TRY BGN HRK".split())
# Keep genuine local quotes only. No native BGN or HRK quotes after euro adoption.
ADOPTION = {"BGN": date(2026, 1, 1), "HRK": date(2023, 1, 1)}


@lru_cache(maxsize=100)
def _holidays(year):
    # ECB TARGET closing days, in effect since 2002.
    # https://www.ecb.europa.eu/ecb/contacts/working-hours/html/index.en.html
    sunday = easter(year)
    return {date(year, 1, 1), sunday-timedelta(days=2), sunday+timedelta(days=1),
            date(year, 5, 1), date(year, 12, 25), date(year, 12, 26)}


def _calendar(start, end):
    while start < end:
        if start.weekday() < 5 and start not in _holidays(start.year):
            yield start
        start += timedelta(days=1)


def _rate(text, name, when):
    if not re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,12})?", text) or Decimal(text) <= 0:
        raise ValueError(f"ECB missing or invalid {name} quote on {when}")
    return Decimal(text)


def _monthly(text, today, start=START):
    cutoff = today.replace(day=1)
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    header = [c.strip() for c in next(reader, [])]
    if header and not header[-1]:
        header.pop()  # The historical CSV has a trailing comma.
    if (not header or header[0] != "Date" or len(set(header)) != len(header)
            or "USD" not in header or "EUR" in header
            or set(CURRENCIES) - {"EUR"} - set(header)):
        raise ValueError("ECB historical CSV has missing or ambiguous columns")
    pos = {name: idx for idx, name in enumerate(header)}
    series = {name: defaultdict(list) for name in CURRENCIES}
    seen = set()
    for row in reader:
        if not row:
            continue
        day = date.fromisoformat(row[0].strip())
        if day > today:
            raise ValueError("Future ECB date")
        if day < start or day >= cutoff:
            continue
        if day in seen:
            raise ValueError(f"Duplicate ECB date {day}")
        seen.add(day)
        if len(row) == len(header)+1 and not row[-1].strip():
            row.pop()
        if len(row) != len(header):
            raise ValueError(f"Misaligned ECB row {day}")
        period = day.isoformat()[:7]
        usd = _rate(row[pos["USD"]].strip(), "USD", day)
        for name in CURRENCIES:
            if name == "EUR":
                series[name][period].append(usd)
                continue
            cell = row[pos[name]].strip()
            if name in ADOPTION and day >= ADOPTION[name]:
                if cell not in ("N/A", ""):
                    raise ValueError(f"Unexpected {name} quote after euro adoption")
                continue
            series[name][period].append(usd/_rate(cell, name, day))
    different = seen.symmetric_difference(_calendar(start, cutoff))
    if different or not seen:
        raise ValueError(f"ECB calendar mismatch, first difference {min(different, default=start)}")
    return {name: [dict(period=month, value=float(sum(items)/len(items)), days=len(items),
                        source=URL) for month, items in sorted(buckets.items())]
            for name, buckets in series.items()}


def parse_archive(blob, today):
    if len(blob) > LIMIT:
        raise ValueError("Oversized ECB archive")
    with ZipFile(io.BytesIO(blob)) as z:
        entries = [x for x in z.infolist() if x.filename == "eurofxref-hist.csv"]
        if len(entries) != 1 or not (0 < entries[0].file_size <= LIMIT):
            raise ValueError("Expected a unique ECB historical CSV")
        text = z.read(entries[0]).decode("utf-8-sig")
    return _monthly(text, today)


def collect():
    import requests
    result = requests.get(URL, timeout=(10,40))
    result.raise_for_status()
    dest = urlsplit(result.url)
    if dest.scheme != "https" or dest.netloc != "www.ecb.europa.eu":
        raise ValueError("Unexpected ECB redirect")
    return parse_archive(result.content, datetime.now(timezone.utc).date())
