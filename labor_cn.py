"""NBS annual nominal wages, urban private manufacturing and regional employees (CNY).
Regional figures cover all industries and are not added to manufacturing.
"""
from datetime import date
from functools import lru_cache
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


@lru_cache(maxsize=32)
def _download(url):
    import requests
    if not _official(url):
        raise ValueError("Unexpected NBS source")
    r = requests.get(url, timeout=(8, 20), headers={"Accept-Language": "zh-CN,zh;q=0.9"})
    r.raise_for_status()
    if not _official(r.url):
        raise ValueError("Unexpected NBS redirect")
    return r.content.decode("utf-8-sig")


REGIONS = {"东部地区": "east", "中部地区": "central", "西部地区": "west", "东北地区": "northeast"}


def _parse(page, year, regional):
    """Identify the private-industry table by caption, headers, metric and change."""
    doc = html.fromstring(page)
    group = "区域" if regional else "行业"
    label = r"(?:四大)?区域" if regional else r"行业(?:门类)?"
    caption = re.compile(rf"{year}年城镇私营单位分{label}就业人员年平均工资")
    title = ""
    rows = {name: set() for name in (REGIONS if regional else ["制造业"])}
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
        if cells[0] == group:
            in_table = None
            if (len(cells) == 4 and cells[1:3] == [f"{year}年", f"{year-1}年"]
                    and "增长" in cells[3] and caption.search(title)):
                in_table = part.xpath("ancestor::table[1]")[0]
        elif (cells[0] in rows and in_table is not None
              and part.xpath("ancestor::table[1]")[0] is in_table):
            if len(cells) != 4 or not all(re.fullmatch(r"[1-9]\d{3,6}", x) for x in cells[1:3]):
                raise ValueError(f"Unexpected NBS wage scale in {year}")
            now, old = map(int, cells[1:3])
            growth = cells[3].rstrip("%％").replace("−", "-")
            if not re.fullmatch(r"[-+]?\d+(?:\.\d+)?", growth):
                raise ValueError(f"Missing NBS growth rate in {year}")
            if abs(Decimal(now-old)*100/old - Decimal(growth)) > Decimal("0.055"):
                raise ValueError(f"NBS wage growth does not reconcile for {year}")
            rows[cells[0]].add((now, old))
    parsed = {}
    for name, pairs in rows.items():
        if len(pairs) != 1:
            raise ValueError(f"NBS private {name} {year}: found {len(pairs)} distinct rows")
        now, old = pairs.pop()
        parsed[REGIONS.get(name, "manufacturing")] = {year-1: old, year: now}
    return parsed


def parse_release(page, year):
    return _parse(page, year, False)["manufacturing"]


def parse_regions(page, year):
    return _parse(page, year, True)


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


def _collect(regional):
    releases = {**RELEASES, **_discover(date.today())}
    groups = {}
    for y, url in sorted(releases.items()):
        for group, pair in _parse(_download(url), y, regional).items():
            obs = groups.setdefault(group, {})
            for yr, amount in pair.items():
                if yr in obs and obs[yr]["value"] != amount:
                    print(f"NBS revised {group} wages for {yr} in {y} release")
                obs[yr] = dict(period=str(yr), value=float(amount), source=url)
    if any(sorted(obs) != list(range(2019, max(releases)+1)) for obs in groups.values()):
        raise ValueError("Incomplete NBS annual coverage")
    return {group: [obs[y] for y in sorted(obs)] for group, obs in groups.items()}


def collect():
    """Annual manufacturing wages nationwide, not regional averages."""
    return _collect(False)["manufacturing"]


def collect_regions():
    """Independent regional all-industry averages, not industrial wages."""
    return _collect(True)
