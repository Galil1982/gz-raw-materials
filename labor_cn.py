"""NBS annual nominal wages, employees in urban private manufacturing (CNY).
No interpolation, estimates, all-industry totals or non-private tables.
"""
from datetime import date
from decimal import Decimal
import re
from urllib.parse import urljoin, urlsplit

from lxml import html


INDEX = "https://www.stats.gov.cn/sj/zxfb/"
# Each industry table has two explicitly dated columns. For an overlapping year
# the more recent table is authoritative, including any statistical revisions.
RELEASES = {
    2020: INDEX + "202302/t20230203_1901109.html",
    2022: INDEX + "202305/t20230509_1939286.html",
    2024: INDEX + "202505/t20250516_1959826.html",
    2025: INDEX + "202605/t20260515_1963707.html",
}


def _clean(text):
    return re.sub(r"[\s\u200b\ufeff]+", "", text)


def _official(url):
    p = urlsplit(url)
    return p.scheme == "https" and p.netloc == "www.stats.gov.cn" and p.path.startswith("/sj/")


def _download(url):
    import requests
    if not _official(url):
        raise ValueError("Unexpected NBS source")
    r = requests.get(url, timeout=(8, 20), headers={"Accept-Language": "zh-CN,zh;q=0.9"})
    r.raise_for_status()
    if not _official(r.url):
        raise ValueError("Unexpected NBS redirect")
    return r.content.decode("utf-8-sig")


def parse_release(page, year):
    """Identify the private-industry table by caption, headers, metric and change."""
    doc = html.fromstring(page)
    caption = re.compile(rf"{year}年城镇私营单位分行业(?:门类)?就业人员年平均工资")
    title = ""
    rows = set()
    in_table = None
    # NBS sometimes renders the same article several times for different devices.
    # Keep the nearest visible text even when a caption is split over nested spans.
    for part in doc.xpath("//text()[not(parent::script or parent::style)] | //tr"):
        if isinstance(part, str):
            title = (title + _clean(part))[-200:]
            continue
        cells = [_clean(el.text_content()) for el in part.xpath("./th|./td")]
        if not cells:
            continue
        if cells[0] == "行业":
            in_table = None
            if (len(cells) == 4 and cells[1:3] == [f"{year}年", f"{year-1}年"]
                    and "增长" in cells[3] and caption.search(title)):
                in_table = part.xpath("ancestor::table[1]")[0]
        elif (cells[0] == "制造业" and in_table is not None
              and part.xpath("ancestor::table[1]")[0] is in_table):
            if len(cells) != 4 or not all(re.fullmatch(r"[1-9]\d{3,6}", x) for x in cells[1:3]):
                raise ValueError(f"Unexpected NBS wage scale in {year}")
            now, old = map(int, cells[1:3])
            growth = cells[3].rstrip("%％").replace("−", "-")
            if not re.fullmatch(r"[-+]?\d+(?:\.\d+)?", growth):
                raise ValueError(f"Missing NBS growth rate in {year}")
            if abs(Decimal(now-old)*100/old - Decimal(growth)) > Decimal("0.055"):
                raise ValueError(f"NBS wage growth does not reconcile for {year}")
            rows.add((now, old))
    if len(rows) != 1:
        raise ValueError(f"NBS private manufacturing {year}: found {len(rows)} distinct rows")
    now, old = rows.pop()
    return {year-1: old, year: now}


def _discover(today):
    latest = max(RELEASES)
    if today.year - 1 <= latest:
        return {}
    extra = {}
    # Look up new official releases from the NBS publication index. No URL guessing.
    # The 2025 release is in the first eight pages in December 2026.
    for number in range(20 * (today.year - 1 - latest)):
        url = INDEX if not number else INDEX + f"index_{number}.html"
        doc = html.fromstring(_download(url))
        dates = []
        for a in doc.xpath("//a[@href]"):
            dest = urljoin(url, a.get("href"))
            hit = re.search(r"/t(20\d{6})_\d+\.html$", dest)
            if not hit or not _official(dest):
                continue
            dates.append(hit.group(1))
            title = _clean(a.get("title") or a.text_content())
            m = re.fullmatch(r"(20\d\d)年城镇单位就业人员年平均工资情况", title)
            if m and latest < int(m.group(1)) < today.year:
                extra[int(m.group(1))] = dest
        if set(range(latest+1, today.year)) <= set(extra):
            break
        if dates and min(dates) < f"{latest+2}0101":
            break
    # Avoid silently claiming a fully refreshed history if discovery breaks.
    due = today.year - (1 if today.month >= 8 else 2)
    if not set(range(latest+1, due+1)) <= set(extra):
        raise ValueError(f"Review NBS annual wage releases through {due}")
    return extra


def collect():
    releases = {**RELEASES, **_discover(date.today())}
    observations = {}
    for y, url in sorted(releases.items()):
        for yr, amount in parse_release(_download(url), y).items():
            if yr in observations and observations[yr]["value"] != amount:
                print(f"NBS revised private manufacturing wages for {yr} in {y} release")
            observations[yr] = dict(period=str(yr), value=float(amount), source=url)
    if sorted(observations) != list(range(2019, max(releases)+1)):
        raise ValueError("Incomplete NBS annual coverage")
    return [observations[y] for y in sorted(observations)]
