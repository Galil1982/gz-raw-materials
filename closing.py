"""Supplemental end of day observations, separate from the official intraday reference."""
import base64
import binascii
import json
import math
import re
import struct
from datetime import datetime
from decimal import Decimal
from lxml import etree, html
from fetch import normalize, START, TODAY, download

URL = "https://stock-marketdata.com/copper.html"
HISTORY = "https://stock-marketdata.com/time-series/charts/commodity-copper-lme.html"
CHECK = "https://www.cnyes.com/futures/basicmetal.aspx"
CLOSE = "lme_cu_close"


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate chart JSON key: {key}")
        result[key] = value
    return result


def _invalid_constant(value):
    raise ValueError(f"invalid chart JSON constant: {value}")


def chart_series(page):
    """Read the linked chart's daily trace as data; never execute its JavaScript.

    The first figure contains a visible daily LME trace and a hidden monthly
    trace. Only the daily trace is eligible. Plotly encodes its y values as
    little-endian float64, aligned one-for-one with ISO date strings in x.
    """
    match = re.search(r'\bPlotly\.newPlot\(\s*"[^"\\]+"\s*,\s*', page)
    if match is None:
        raise ValueError("LME copper chart data missing")
    decoder = json.JSONDecoder(object_pairs_hook=_unique_object,
                               parse_constant=_invalid_constant)
    traces, end = decoder.raw_decode(page[match.end():])
    if not page[match.end() + end:].lstrip().startswith(",") or not isinstance(traces, list):
        raise ValueError("invalid LME copper chart arguments")
    candidates = [trace for trace in traces if isinstance(trace, dict)
                  and trace.get("name") == "LME銅"
                  and trace.get("visible") is True
                  and trace.get("type") == "scatter"]
    if len(candidates) != 1:
        raise ValueError("daily LME copper trace missing or ambiguous")
    trace = candidates[0]
    dates, encoded = trace.get("x"), trace.get("y")
    if not isinstance(dates, list) or len(dates) < 2:
        raise ValueError("daily LME copper dates missing")
    if (not isinstance(encoded, dict) or set(encoded) != {"dtype", "bdata"}
            or encoded["dtype"] != "f8" or not isinstance(encoded["bdata"], str)):
        raise ValueError("unsupported LME copper binary encoding")
    try:
        binary = base64.b64decode(encoded["bdata"], validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError("invalid LME copper base64") from exc
    if len(binary) != len(dates) * 8:
        raise ValueError("LME copper date and binary lengths differ")
    prices = struct.unpack(f"<{len(dates)}d", binary)
    pairs, previous = [], None
    for stamp, price in zip(dates, prices):
        if not isinstance(stamp, str) or not re.fullmatch(
                r"\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.0{1,6})?)?", stamp):
            raise ValueError("invalid LME copper ISO date")
        day = datetime.fromisoformat(stamp).date()
        if previous is not None and day <= previous:
            raise ValueError("LME copper dates are duplicate or not ascending")
        previous = day
        if not math.isfinite(price) or price <= 0:
            raise ValueError(f"invalid LME copper price on {day}")
        if day > TODAY:
            raise ValueError(f"future LME copper observation: {day}")
        if day < START:
            continue
        if day.weekday() >= 5:
            raise ValueError(f"weekend LME copper observation: {day}")
        pairs.append((day, price))
    if len(pairs) < 2 or not any((right[0] - left[0]).days <= 4
                                 for left, right in zip(pairs, pairs[1:])):
        raise ValueError("LME copper trace does not contain daily observations")
    return normalize(pairs)


def _close_document(page):
    try:
        return html.fromstring(page)
    except (etree.ParserError, ValueError) as exc:
        raise ValueError("invalid copper close document") from exc


def _close_number(text):
    text = text.replace("−", "-")
    if not re.fullmatch(r"[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?", text):
        raise ValueError("invalid copper close number")
    return Decimal(text.replace(",", ""))


def table_series(page, *, exact=False):
    for table in _close_document(page).xpath("//table"):
        lines = [[" ".join(c.text_content().split()) for c in tr.xpath("./th|./td")]
                 for tr in table.xpath(".//tr")]
        if (not lines or len(lines[0]) < 3
                or lines[0][1].replace(" ", "") != "LME銅"
                or lines[0][2].replace(" ", "") != "前日比"):
            continue
        pairs, deltas = [], {}
        for row in lines[1:]:
            if not row:
                continue
            if len(row) < 3:
                raise ValueError("incomplete copper close row")
            day = datetime.strptime(row[0], "%Y年%m月%d日").date()
            if day > TODAY:
                raise ValueError(f"future copper quote: {day}")
            if day.weekday() >= 5:
                raise ValueError("weekend copper quote")
            price = _close_number(row[1])
            if price <= 0:
                raise ValueError("nonpositive copper close price")
            pairs.append((day, price))
            deltas[day] = _close_number(row[2])
        for (d, value), (prior, before) in zip(pairs, pairs[1:]):
            if prior >= d or value - before != deltas[d]:
                raise ValueError(f"close or delta mismatch on {d}")
        values = normalize(pairs)
        if exact:
            prices = dict(pairs)
            return {day: prices[day] for day in values}
        return values
    raise ValueError("LME 3M close table missing")


def latest_cross(page, *, exact=False):
    matches = []
    for tr in _close_document(page).xpath("//tr"):
        cells = [" ".join(t.text_content().split()) for t in tr.xpath("./th|./td")]
        if len(cells) < 7 or cells[1:4] != ["銅(期貨3月)", "LME", "美元/噸"]:
            continue
        day = datetime.strptime(cells[0], "%Y/%m/%d").date()
        price, delta = _close_number(cells[4]), _close_number(cells[5])
        if price <= 0:
            raise ValueError("nonpositive copper cross-check price")
        matches.append((day, price, delta))
    if len(matches) != 1:
        raise ValueError("3M copper close cross-check missing or ambiguous")
    day, price, delta = matches[0]
    return (day, price, delta) if exact else (day, float(price), float(delta))


def copper_recent():
    """Validate the public recent close table without fetching the history chart."""
    recent = table_series(download(URL), exact=True)
    dates = list(recent)
    if len(dates) < 2:
        raise ValueError("at least two recent copper close observations required")
    day, check, delta = latest_cross(download(CHECK), exact=True)
    if dates[-1] != day or recent[day] != check:
        raise ValueError("closing vendors disagree on date or price")
    if recent[dates[-1]] - recent[dates[-2]] != delta:
        raise ValueError("closing vendors disagree on previous session")
    if (TODAY - day).days > 8:
        raise ValueError("closing quote more than eight calendar days old")
    print(f"Recent closing checks matched for {day}, {len(recent)} dated quotes")
    return normalize(recent.items())


def copper_close():
    recent = table_series(download(URL))
    values = chart_series(download(HISTORY))
    if any(day not in values for day in recent):
        raise ValueError("LME copper chart misses recent table observations")
    if any(values[day] != price for day, price in recent.items()):
        raise ValueError("LME copper chart and table disagree on historical prices")
    if list(values)[-1] != list(recent)[-1]:
        raise ValueError("LME copper chart and table disagree on latest date")
    day, check, delta = latest_cross(download(CHECK))
    dates = list(values)
    if len(values) < 2 or dates[-1] != day or values[day] != check:
        raise ValueError("closing vendors disagree on date or price")
    change = Decimal(str(values[dates[-1]])) - Decimal(str(values[dates[-2]]))
    if change != Decimal(str(delta)):
        raise ValueError("closing vendors disagree on previous session")
    if (TODAY - day).days > 8:
        raise ValueError("closing quote more than eight calendar days old")
    print(f"Closing checks matched for {day}, {len(values)} dated quotes; "
          f"{len(recent)} chart/table observations matched")
    return values


