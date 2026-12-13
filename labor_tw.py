"""Taiwan NDC dataset 6099, manufacturing labor costs per unit of output.
DGBAS total employee payroll / production. Unadjusted monthly index, 2021=100.
The archive is re-read as a whole so revisions never splice two vintages.
"""
import csv
from datetime import date, datetime, timezone
import io
import math
import re
import unicodedata
from zipfile import ZipFile

SOURCE = "https://data.gov.tw/dataset/6099"
# Official download listed under 資料資源下載網址 on the metadata page above.
URL = ("https://ws.ndc.gov.tw/Download.ashx?icon=.zip&n=5pmv5rCj5oyH5qiZ5Y%2BK54eI6JmfLnppcA%3D%3D"
       "&u=LzAwMS9hZG1pbmlzdHJhdG9yLzEwL3JlbGZpbGUvNTc4MS82MzkyL2VhMjM1YmQ5LWQwNTItNGE2OS1hYmZjLWQ1Yzc4NWQzZDBlMi56aXA%3D")
FIELD = "製造業單位產出勞動成本指數"
LIMIT = 12 * 1024 * 1024


def _decode(blob):
    for enc in ("utf-8-sig", "cp950"):
        try:
            return blob.decode(enc)
        except UnicodeError:
            pass
    raise ValueError("NDC: unsupported text encoding")


def _clean(cell):
    return "".join(unicodedata.normalize("NFKC", cell).split()).strip('="\ufeff')


def _period(raw):
    text = _clean(raw).upper()
    m = re.fullmatch(r"(\d{3,4})[-./年M](\d{1,2})(?:月|[-./]\d{1,2}日?)?", text)
    if not m:
        m = re.fullmatch(r"(\d{3,4})(\d{2})", text)
    if not m:
        raise ValueError("NDC: unexpected month " + repr(text[:24]))
    year, month = map(int, m.groups())
    if year < 1000:  # Republic of China calendar
        year += 1911
    return date(year, month, 1).isoformat()[:7]


def _series(blob):
    reader = csv.reader(io.StringIO(_decode(blob), newline=""))
    for n, header in enumerate(reader):
        if n > 8:
            return None
        cells = [_clean(c) for c in header]
        columns = [i for i, c in enumerate(cells) if FIELD in c]
        if not columns:
            continue
        idx = columns[0]
        if len(columns) != 1 or not re.fullmatch(FIELD + r"\((?:Index)?2021=100\)", cells[idx], re.I):
            raise ValueError("NDC: ambiguous field or changed unit cost base")
        dates = [i for i, c in enumerate(cells) if c.lower() in ("date", "年月", "日期", "年月別")]
        if len(dates) != 1:
            raise ValueError("NDC: ambiguous month column")
        pos = dates[0]
        break
    else:
        return None
    result = {}
    for row in reader:
        if not any(x.strip() for x in row):
            continue
        if len(row) != len(header):
            raise ValueError("NDC: shifted CSV columns")
        ym = _period(row[pos])
        if ym < "2019-01":
            continue
        if ym in result:
            raise ValueError("NDC: duplicate month " + ym)
        cell = _clean(row[idx])
        if cell.upper() in ("", "-", "--", "…", "...", "NA", "N/A", "NULL"):
            result[ym] = None
            continue
        value = float(cell)
        if not math.isfinite(value) or value <= 0:
            raise ValueError("NDC: invalid index " + ym)
        result[ym] = value
    return result


def parse(payload, today=None):
    if len(payload) > LIMIT:
        raise ValueError("NDC: unexpected file size")
    with ZipFile(io.BytesIO(payload)) as archive:
        files = [i for i in archive.infolist() if i.filename.lower().endswith(".csv")
                 and not i.filename.startswith("__MACOSX/")
                 and not i.filename.split("/")[-1].lower().startswith("schema-")]
        if sum(f.file_size for f in files) > LIMIT:
            raise ValueError("NDC: excessive uncompressed size")
        matches = [s for f in files if (s := _series(archive.read(f))) is not None]
    if len(matches) != 1:
        raise ValueError("NDC: expected exactly one monthly manufacturing unit-cost table")
    # Other indicators may publish before unit labor costs. Only empty trailing
    # months are permissible. Every interior month must be populated.
    values = {k: v for k, v in matches[0].items() if v is not None}
    today = today or datetime.now(timezone.utc).date()
    if not values:
        raise ValueError("NDC: missing history")
    result = []
    for n, (ym, value) in enumerate(sorted(values.items())):
        expected = f"{2019+n//12:04d}-{1+n%12:02d}"
        if ym != expected:
            raise ValueError("NDC: missing month " + expected)
        result.append(dict(period=ym, value=value, source=SOURCE))
    age = (today.year - 2019) * 12 + today.month - len(result)
    if age < 1 or age > 4:
        raise ValueError("NDC: stale or unfinished month " + result[-1]["period"])
    return result


def collect():
    import requests
    with requests.get(URL, timeout=(10, 40), stream=True) as response:
        response.raise_for_status()
        data = bytearray()
        for block in response.iter_content(chunk_size=65536):
            data.extend(block)
            if len(data) > LIMIT:
                raise ValueError("NDC: oversized archive")
    return parse(data)
