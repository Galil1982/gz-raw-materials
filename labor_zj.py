"""Zhejiang Bureau of Statistics annual private manufacturing wages (CNY/employee).

The private registration classification changed in 2023. Historical releases
below are checked against independently reviewed tables. Never generate an
observation from a check value or silently accept a revised manufacturing row.
"""
import re
from urllib.parse import urlsplit

from lxml import html

# Publication URLs first. Text reproductions may be used if the publication
# cannot be read (e.g. a picture of the table). Preserve the retrieved URL.
BASE = "https://tjj.zj.gov.cn/"
RELEASES = {
    2023: (BASE+"art/2024/6/18/art_1229129205_5319388.html",
           "https://www.148hz.com/laodongrenshi/13180.html"),
    2024: (BASE+"art/2025/6/11/art_1229129205_5528012.html",
           "https://www.dblive.org/Other/tjj/art/2025/6/11/art_1229129205_5528012.html"),
    2025: (BASE+"col/col1229129205/art/2026/art_d56c2fc8a9d2478b9913488b8e5d1eb8.html",
           "https://zc.51shebao.com/detail/841260", "https://zc.51shebao.com/detail/841267"),
}
# Nonprivate all, nonprivate on-post, private all, private on-post.
# Independent checks: Ningbocat 2932, Gotohui 4868, Zhejiang Release reproduced
# by Ningbo news (2026-06-17, 030783819) and Joyowo (1519760226640519215).
CHECK = {2023: (108026, 108237, 72552, 72739),
         2024: (113468, 113699, 75464, 75718),
         2025: (117187, 117402, 80199, 80504)}


class Unreadable(ValueError):
    """Not a machine-readable release for the requested period."""


def _download(url):
    import requests
    try:
        response = requests.get(url, timeout=(6, 15), headers={"Accept-Language": "zh-CN"})
        response.raise_for_status()
    except requests.RequestException as exc:
        raise Unreadable("Zhejiang download failed") from exc
    dst = urlsplit(response.url)
    if dst.scheme != "https" or dst.netloc != urlsplit(url).netloc:
        raise Unreadable("Unexpected origin of Zhejiang release")
    try:
        return response.content.decode("utf-8-sig")
    except UnicodeDecodeError:
        return response.content.decode("gb18030")


def _clean(value):
    return re.sub(r"[\s\u200b\ufeff]+", "", value)


def parse_release(page, year):
    if not page.strip():
        raise Unreadable("Empty Zhejiang response")
    root = html.fromstring(page)
    visible = _clean("".join(root.xpath("//text()[not(parent::script or parent::style)]")))
    if ("浙江省" not in visible or f"{year}年度单位就业人员分行业年平均工资表" not in visible
            or not re.search("单位[：:]元", visible)):
        raise Unreadable("Missing Zhejiang wage caption or year")
    found = set()
    for table in root.xpath("//table"):
        state = 0
        for tr in table.xpath("./tr|./thead/tr|./tbody/tr"):
            cells = [_clean(c.text_content()) for c in tr.xpath("./th|./td")]
            if not cells:
                continue
            if cells[0] == "行业":
                state = int(cells == ["行业", "非私营", "私营"])
            elif state == 1:
                state = 2 if list(filter(None, cells)) == ["全部","在岗职工","全部","在岗职工"] else 0
            elif state == 2 and cells[0] == "制造业":
                if len(cells) != 5 or any(not re.fullmatch(r"[1-9][0-9]{3,6}", x) for x in cells[1:]):
                    raise ValueError("Invalid Zhejiang manufacturing cells")
                found.add(tuple(map(int, cells[1:])))
    if not found:
        raise Unreadable("Private manufacturing table missing")
    if len(found) != 1:
        raise ValueError("Conflicting Zhejiang manufacturing rows")
    values = found.pop()
    if values != CHECK.get(year):
        raise ValueError(f"Review revised Zhejiang manufacturing wages for {year}")
    return values[2]


def collect(allow_mirrors=True):
    rows = []
    for year, urls in sorted(RELEASES.items()):
        for url in (urls if allow_mirrors else urls[:1]):
            try:
                value = parse_release(_download(url), year)
            except (Unreadable, UnicodeError) as exc:
                print(f"Zhejiang {year} {urlsplit(url).netloc}: {type(exc).__name__}")
                continue
            rows.append(dict(period=str(year), value=float(value), source=url))
            break
        else:
            raise ValueError(f"No verified Zhejiang manufacturing wage for {year}")
    return rows
