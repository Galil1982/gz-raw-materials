"""Israel CBS, Wages and Employment Monthly Statistics, table 1.6.
Manufacturing (C), original nominal average monthly wage per Israeli employee job.
Retain each underlying workbook URL and prefer revisions from newer bulletins.
"""
from datetime import datetime, timezone
from io import BytesIO
import math
import re
import unicodedata

BASE = "https://www.cbs.gov.il/he/publications/DocLib"
ROMAN = ("I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII")


def _norm(x):
    return re.sub(r"[^A-Z0-9א-ת]", "", unicodedata.normalize("NFKC", str(x or "")).upper())


def _records(payload):
    if len(payload) > 6 * 1024 * 1024:
        raise ValueError("CBS: unexpected workbook size")
    if payload.startswith(b"PK"):
        import openpyxl
        book = openpyxl.load_workbook(BytesIO(payload), read_only=True, data_only=True)
        try:
            return list(book.worksheets[0].iter_rows(max_row=80, max_col=48, values_only=True))
        finally:
            book.close()
    if payload.startswith(b"\xd0\xcf\x11\xe0"):
        import xlrd
        book = xlrd.open_workbook(file_contents=payload, on_demand=True)
        try:
            sheet = book.sheet_by_index(0)
            return [sheet.row_values(i) for i in range(min(80, sheet.nrows))]
        finally:
            book.release_resources()
    raise ValueError("CBS: not a workbook")


def parse(rows, expected, source):
    """Read the first NIS block, never annual I-XII rows or index data."""
    headers = [[_norm(v) for v in row] for row in rows[:13]]
    title = "".join(cell for row in headers[:4] for cell in row)
    if "CURRENTPRICES" not in title or "WAGESPEREMPLOYEEJOB" not in title:
        raise ValueError("CBS: expected current-price wages per employee job")
    columns = {i for row in headers for i, v in enumerate(row) if v == "MANUFACTURING"}
    codes = {i for row in headers for i, v in enumerate(row) if v == "C"}
    if len(columns) != 1 or columns != codes:
        raise ValueError("CBS: ambiguous manufacturing column C")
    idx = columns.pop()
    start = next((i for i, row in enumerate(headers) if "NIS" in row or "שח" in row), None)
    if start is None:
        raise ValueError("CBS: missing NIS header")
    data, year = [], None
    for row in rows[start+1:]:
        raw = str(row[2] or "").strip().upper()
        if raw not in ROMAN:
            continue
        if str(row[0] or "").strip():
            year = int(row[0])
        if not year:
            raise ValueError("CBS: missing year on first monthly row")
        period = f"{year:04d}-{ROMAN.index(raw)+1:02d}"
        value = float(row[idx])
        if not math.isfinite(value) or value < 1000:
            raise ValueError("CBS: unexpected wage or index section at " + period)
        if data and data[-1]["period"] >= period:
            raise ValueError("CBS: duplicate or reversed month " + period)
        data.append(dict(period=period, value=value, source=source))
        if period == expected:
            return data
    raise ValueError("CBS: latest period missing " + expected)


def _download(y, m):
    import requests
    directory = f"{BASE}/{y}/y_labor{m:02d}{y%100:02d}"
    for ext in (("xls", "xlsx") if y <= 2021 else ("xlsx", "xls")):
        url = directory + "/e1_06." + ext
        res = requests.get(url, timeout=(10, 30))
        if res.status_code == 404 or res.content.lstrip().lower().startswith((b"<!doctype", b"<html")):
            continue  # The CBS website also returns HTML with HTTP 200 for missing files.
        res.raise_for_status()
        return parse(_records(res.content), f"{y:04d}-{m:02d}", url)
    return None


def collect(today=None):
    now = today or datetime.now(timezone.utc).date()
    # Monthly bulletins appear about three months after the reference period.
    for lag in range(2, 7):
        y, m0 = divmod(now.year * 12 + now.month - 1 - lag, 12)
        latest = _download(y, m0 + 1)
        if latest:
            break
    else:
        raise ValueError("CBS: no recent monthly bulletin")
    # Each workbook has about 28 rolling months. Older issues use .xls.
    # Keep the more recent observation on overlaps, retaining the source URL.
    values = {row["period"]: row for row in latest}
    for year in reversed(range(2020, y + 1, 2)):
        if f"{year-2}-08" >= min(values):
            continue
        older = _download(year, 7) or _download(year+1, 3)
        if not older or older[0]["period"] >= min(values):
            raise ValueError(f"CBS: missing history around {year}")
        for row in older:
            values.setdefault(row["period"], row)
    # Some legacy issues (including July 2020) begin in February 2019.
    if min(values) > "2019-01":
        for year, month in ((2020, 3), (2019, 7), (2019, 3)):
            for row in _download(year, month) or []:
                values.setdefault(row["period"], row)
            if min(values) <= "2019-01":
                break
    rows = [values[p] for p in sorted(values) if p >= "2019-01"]
    for n, row in enumerate(rows):
        expected = f"{2019+n//12:04d}-{1+n%12:02d}"
        if row["period"] != expected:
            raise ValueError("CBS: missing monthly wage for " + expected)
    if not rows:
        raise ValueError("CBS: missing 2019 history")
    return rows
