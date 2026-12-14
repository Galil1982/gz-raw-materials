"""Exercise the public three-tab UI. Run with [--live] [--webkit].

The interval oracle uses real public observations, independent of the page's
date helpers. All interactions use isolated, unsigned browser contexts.
"""
import argparse
from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal as D, ROUND_HALF_UP
import json
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser_labor import normalized, site


def start_of(code, end):
    day = date.fromisoformat(end)
    if code == "1W":
        return (day - timedelta(days=7)).isoformat()
    if code == "ALL":
        return "2019-01-01"
    offset = int(code[:-1]) * (12 if code.endswith("Y") else 1)
    year, month = divmod(day.year * 12 + day.month - 1 - offset, 12)
    return date(year, month + 1, min(day.day, monthrange(year, month + 1)[1])).isoformat()


def observations(rows, start, end):
    window = [r for r in rows if start <= r["date"] <= end]
    assert len(window) > 1
    return window, (window[-1]["value"] / window[0]["value"] - 1) * 100


def verify_change(loc, expected, label):
    values = re.findall(r"[+-]?\d+(?:\.\d+)?(?=%)", normalized(loc))
    rounded = expected.quantize(D(".01"), rounding=ROUND_HALF_UP)
    assert values and D(values[-1]) == rounded, (label, str(rounded), values)


def exercise(context, base):
    errors, replies = [], {}
    targets = {urlsplit(base).path + f"data/{s}.json": s for s in ("latest", "comex_hg_t")}

    def allow(route):
        q = route.request
        if q.method != "GET" or q.post_data is not None or not q.url.startswith(base):
            errors.append("unexpected request")
            return route.abort()
        return route.continue_()

    def capture(r):
        key = targets.get(urlsplit(r.url).path)
        if key:
            replies[key] = r

    def data(name):
        r = replies[name]
        assert r.ok
        return json.loads(r.body(), parse_float=D, parse_int=D)

    context.set_default_timeout(12000)
    context.route("**/*", allow)
    page = context.new_page()
    page.on("pageerror", lambda _: errors.append("script"))
    page.on("websocket", lambda _: errors.append("socket"))
    page.on("response", capture)
    loc = page.locator
    tabs = loc("#tabs a")
    tile = loc('#home-tiles [data-id="comex_hg_t"]')
    summary = loc("#home-preview-summary")

    def active(key):
        assert loc('#tabs a[aria-current="page"]').count() == 1
        assert loc(f'#tabs [data-view="{key}"]').get_attribute("aria-current") == "page", key

    def help_text(key):
        button = loc(f'button.ib[data-ib="{key}"]:visible').first
        button.click()
        pop = loc("#ib-pop")
        pop.wait_for()
        assert button.get_attribute("aria-expanded") == "true"
        assert pop.locator("h4").inner_text().strip() and pop.locator("p").inner_text().strip()
        assert pop.evaluate("""el=>{ const r=el.getBoundingClientRect();
            return r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1 }""")
        if key == "pair":
            page.keyboard.press("Escape")
        else:
            loc("#ib-dismiss").click()
        assert pop.is_hidden() and button.get_attribute("aria-expanded") == "false"

    def layout():
        assert not errors, errors
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "overflow"

    def canvas(container):
        element = container.locator("canvas").first
        element.wait_for()
        box = element.bounding_box()
        assert box and box["width"] > 10 and box["height"] > 8

    def preview():
        loc("#home-preview").wait_for()
        plot = loc("#home-preview-chart")
        canvas(plot)
        text = normalized(summary)
        assert "%" in text, text
        # A title change alone is not enough. The plotted data must change too.
        lines = plot.evaluate("""el => echarts.getInstanceByDom(el).getOption().series
            .filter(s=>s.type==='line' && s.data.length>1)
            .map(s=>[s.data.length,s.data[0],s.data.at(-1)])""")
        assert lines
        layout()
        return text, lines

    def changed(before):
        now = preview()
        assert now[0] != before[0] and now[1] != before[1], "stale home preview"
        return now

    def press(section, code):
        button = loc(f'#{section}-ranges button[data-r="{code}"]')
        button.click()
        assert button.get_attribute("aria-pressed") == "true", (section, code)

    page.goto(base, wait_until="networkidle")
    tile.wait_for()
    assert tabs.evaluate_all("a=>a.map(t=>t.dataset.view)") == ["home", "compare", "supplier"]
    active("home")
    copper = data("comex_hg_t")["rows"]
    end = max(v["last"] for v in data("latest")["series"].values() if not v.get("internal"))

    def tile_check(a, b):
        points, expected = observations(copper, a, b)
        canvas(tile)
        verify_change(tile, expected, ("COMEX", a, b))
        day = date.fromisoformat(points[-1]["date"]).strftime("%d.%m.%Y")
        value = f"{points[-1]['value']:.2f}"
        text = normalized(tile).replace(",", "")
        assert day in text and value in text, (day, value, text)
        layout()

    options = loc("#home-ranges button[data-r]").evaluate_all("buttons=>buttons.map(x=>x.dataset.r)")
    assert set("1W 1M 3M 1Y 3Y 5Y ALL CUSTOM".split()) <= set(options)
    for scope in ("home", "rank"):
        assert loc(f'#{scope}-ranges [data-r="3M"]').get_attribute("aria-pressed") == "true"
    tile_check(start_of("3M", end), end)
    for key in ("refresh", "pair", "tiles", "rank"):
        help_text(key)
    initial = preview()
    loc("#home-country").select_option("tw")
    tw = changed(initial)
    loc("#home-instruments-search").fill("PP")
    loc('#home-instruments [data-instrument="dce_pp"]').click()
    pp = changed(tw)
    loc("#home-country").select_option("cn")
    cn = changed(pp)
    loc("#home-instruments-search").fill("COMEX")
    loc('#home-instruments [data-instrument="comex_hg_t"]').click()
    before = changed(cn)
    assert before == initial
    for code in ("1M", "1W", "3M"):
        press("home", code)
        tile_check(start_of(code, end), end)
        before = changed(before)
    assert before == initial
    press("home", "CUSTOM")
    loc("#home-from").fill("2026-09-11")
    loc("#home-to").fill("2026-09-25")
    tile_check("2026-09-11", "2026-09-25")
    past = changed(initial)
    press("home", "3M")
    tile_check(start_of("3M", end), end)
    assert changed(past) == initial

    def ranking(code):
        _, expected = observations(copper, start_of(code, end), end)
        side = "up" if expected > 0 else "down"
        rank = loc(f'#home-{side} [data-id^="comex_hg"]')
        assert rank.count() >= 1, (code, side)
        verify_change(rank.first, expected, ("ranking", code))
        tile_check(start_of("3M", end), end)
        assert preview() == initial, "rank affected preview"
        return normalized(rank.first)

    ranks = [ranking("3M")]
    for code in ("1M", "6M", "3M"):
        press("rank", code)
        ranks.append(ranking(code))
    assert len(set(ranks)) == 3 and ranks[-1] == ranks[0]

    tile.click()
    page.wait_for_url(base + "#prices")
    canvas(loc("#pr-chart"))
    active("home")
    help_text("chg")
    layout()
    loc('#tabs [data-view="home"]').click()
    tile.wait_for()
    active("home")
    assert preview() == initial

    loc('#tabs [data-view="compare"]').click()
    loc("#cmp-select").wait_for()
    active("compare")
    help_text("latest")
    explanation = loc(".compare-explanation")
    explanation.locator("summary").click()
    expect(explanation.locator("p")).to_be_visible()
    expect(explanation.locator("p")).to_contain_text("כל מדד מתחיל ב־100")
    expect(loc("#cmp-table")).to_be_hidden()
    loc("#cmp-sources-detail > summary").click()
    expect(loc("#cmp-table")).to_be_visible()
    for mode in ("daily", "monthly", "daily"):
        button = loc(f'#cmp-modes [data-mode="{mode}"]')
        button.click()
        assert button.get_attribute("aria-pressed") == "true", mode
        chips = loc("#cmp-select")
        labels = chips.inner_text()
        assert "סגירה" not in labels and "ייחוס" not in labels, labels
        assert chips.locator('[data-id^="comex_hg"]').count() == 1
        canvas(loc("#cmp-chart"))
        loc("#cmp-table tbody tr").first.wait_for()
        layout()
    loc('#tabs [data-view="supplier"]').click()
    page.goto(base+"#supplier-details", wait_until="networkidle")
    loc("#qc-country").wait_for()
    active("supplier")
    for key in ("claim", "offer", "lci"):
        help_text(key)
    loc("#qc-demand").fill("6.5")
    help_text("weights")
    print("PASS contextual help for all three tabs")
    layout()
    page.close()
    assert not errors, errors


def run(browser, base, label, options):
    context = browser.new_context(service_workers="block", **options)
    try:
        exercise(context, base)
    finally:
        context.close()
    print("PASS three tabs", label, "live preview, periods, historical tiles, ranking and comparison")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--webkit", action="store_true")
    args = parser.parse_args()
    if not __debug__:
        raise SystemExit("Assertions required")
    with site(args.live) as base, sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True)
        for width, height in ((360, 800), (1440, 960)):
            run(chrome, base, f"Chrome {width}x{height}", {"viewport": dict(width=width, height=height)})
        chrome.close()
        if args.webkit:
            webkit = pw.webkit.launch(headless=True)
            run(webkit, base, "WebKit iPhone 13 viewport", pw.devices["iPhone 13"])
            webkit.close()


if __name__ == "__main__":
    main()

