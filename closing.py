"""Supplemental end of day observations, separate from the official intraday reference."""
from datetime import datetime
from decimal import Decimal
from lxml import html
from fetch import normalize, TODAY, download

URL = "https://stock-marketdata.com/copper.html"
CHECK = "https://www.cnyes.com/futures/basicmetal.aspx"
CLOSE = "lme_cu_close"


def table_series(page):
    for table in html.fromstring(page).xpath("//table"):
        lines = [[" ".join(c.text_content().split()) for c in tr.xpath("./th|./td")]
                 for tr in table.xpath(".//tr")]
        if not lines or len(lines[0]) < 2 or lines[0][1].replace(" ", "") != "LME銅":
            continue
        pairs, deltas = [], {}
        for row in lines[1:]:
            if not row:
                continue
            day = datetime.strptime(row[0], "%Y年%m月%d日").date()
            if day.weekday() >= 5:
                raise ValueError("weekend copper quote")
            clean = lambda x: Decimal(x.replace(",", "").replace("−", "-"))
            pairs.append((day, clean(row[1])))
            deltas[day] = clean(row[2])
        for (d, value), (prior, before) in zip(pairs, pairs[1:]):
            if day > TODAY or prior >= d or abs(value - before - deltas[d]) > Decimal('0.01'):
                raise ValueError(f"close or delta mismatch on {d}")
        return normalize(pairs)
    raise ValueError("LME 3M close table missing")


def latest_cross(page):
    for tr in html.fromstring(page).xpath("//tr"):
        cells = [" ".join(t.text_content().split()) for t in tr.xpath("./th|./td")]
        if len(cells) < 7 or cells[1:4] != ["銅(期貨3月)", "LME", "美元/噸"]:
            continue
        day = datetime.strptime(cells[0], "%Y/%m/%d").date()
        return day, float(cells[4].replace(",", "")), float(cells[5].replace(",", ""))
    raise ValueError("3M copper close cross-check missing")


def copper_close():
    values = table_series(download(URL))
    day, check, delta = latest_cross(download(CHECK))
    dates = list(values)
    if len(values) < 2 or dates[-1] != day or values[day] != check:
        raise ValueError("closing vendors disagree on date or price")
    if abs(values[dates[-1]] - values[dates[-2]] - delta) > 0.01:
        raise ValueError("closing vendors disagree on previous session")
    if (TODAY - day).days > 8:
        raise ValueError("closing quote more than eight calendar days old")
    print(f"Closing checks matched for {day}, {len(values)} dated quotes")
    return values
