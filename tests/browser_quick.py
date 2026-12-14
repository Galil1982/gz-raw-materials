"""Public quick comparison. Run python tests/browser_quick.py [--live] [--webkit].

Use fresh contexts only. The calculation oracle reads original JSON responses,
never application data structures, and performs currency conversion in Decimal.
"""
import argparse
from calendar import monthrange
from datetime import date
from decimal import Decimal as D, ROUND_HALF_UP
import json
import re
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from browser_labor import normalized, site


def quarter_ago(end):
    day = date.fromisoformat(end)
    year, month = divmod(day.year * 12 + day.month - 4, 12)
    return date(year, month + 1, min(day.day, monthrange(year, month + 1)[1])).isoformat()


def ratio(rows, start, end):
    def last(day):
        return next(v for t, v in reversed(rows) if t <= day)
    return last(end) / last(start)


def check_percent(field, factor, label):
    expected = ((factor - 1) * 100).quantize(D(".01"), rounding=ROUND_HALF_UP)
    actual = re.findall(r"[+-]?\d+(?:\.\d+)?(?=%)", normalized(field))
    assert actual and D(actual[0]) == expected, (label, str(expected), actual)


def exercise(context, base):
    errors, replies = [], {}
    paths = {urlsplit(base).path + "data/" + name + ".json": name
             for name in ("latest", "quick_fx", "comex_hg_t", "cny_usd", "twd_usd", "dce_pp")}

    def intercept(route):
        q = route.request
        if not q.url.startswith(base) or q.method != "GET" or q.post_data is not None:
            errors.append("unexpected request")
            return route.abort()
        return route.continue_()

    def capture(response):
        name = paths.get(urlsplit(response.url).path)
        if name:
            replies[name] = response

    def load(name):
        assert name in replies and replies[name].ok, name
        return json.loads(replies[name].body(), parse_float=D, parse_int=D)

    context.set_default_timeout(12000)
    context.route("**/*", intercept)
    page = context.new_page()
    page.on("pageerror", lambda _: errors.append("script"))
    page.on("websocket", lambda _: errors.append("socket"))
    page.on("response", capture)
    loc = page.locator
    home = lambda key: loc("#home-" + key)
    quick = lambda key: loc("#qc-" + key)

    def layout():
        assert not errors, errors
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "overflow"

    def pair(control, local, quote="USD"):
        assert control.input_value() == quote
        label = control.evaluate("select => select.selectedOptions[0].textContent")
        assert local + "/" + quote in re.sub(r"[\s\u200e\u200f\u2066-\u2069]", "", label), local

    def period(key):
        btn = loc(f'#qc-ranges button[data-r="{key}"]')
        btn.click()
        assert btn.get_attribute("aria-pressed") == "true", key
        if key != "CUSTOM":
            quick("local").wait_for()
            assert quick("error").is_hidden() and "%" in quick("local").inner_text(), key

    def normalized_plot():
        loc("#qc-chart canvas").first.wait_for()
        assert quick("chart").evaluate("""el => {
            const series=echarts.getInstanceByDom(el).getOption().series.filter(s=>s.type==='line');
            return series.length===3 && series.every(s=>{
                const first=s.data[0]?.value ?? s.data[0];
                const start=Array.isArray(first) ? first[1] : first;
                return s.data.length>1 && Math.abs(start-100)<1e-7;
            });
        }"""), "normalized chart"

    page.goto(base, wait_until="networkidle")
    home("compare").wait_for()
    assert home("material").input_value() == "copper"
    assert home("country").input_value() == "cn"
    pair(home("pair"), "CNY")
    loc("#home-instruments-search").fill("PP")
    loc('#home-instruments [data-instrument="dce_pp"]').click()
    home("country").select_option("gr")
    pair(home("pair"), "EUR")
    loc("#home-instruments-search").fill("COMEX")
    loc('#home-instruments [data-instrument="comex_hg_t"]').click()
    home("country").select_option("cn")
    pair(home("pair"), "CNY")
    layout()
    home("compare").click()
    page.wait_for_url(base + "#supplier")
    page.goto(base+"#supplier-details", wait_until="networkidle")
    quick("country").wait_for()
    assert quick("country").input_value() == "cn"
    assert quick("material").input_value() == "copper"
    assert quick("basis").input_value() == "comex_hg_t"
    pair(quick("pair"), "CNY")
    for key in ("1W", "1M", "1Y", "3Y", "5Y", "ALL", "3M"):
        period(key)
    normalized_plot()
    layout()
    end = max(v["last"] for v in load("latest")["series"].values() if not v.get("internal"))
    start = quarter_ago(end)

    def growth(name):
        return ratio([(r["date"], r["value"]) for r in load(name)["rows"]], start, end)

    def result(material, currency, quote=D(1)):
        quick("local").wait_for()
        assert quick("error").is_hidden() and quick("summary").inner_text().strip()
        check_percent(quick("quote"), material / quote, "material in quote")
        check_percent(quick("fx"), currency / quote, "supplier pair")
        check_percent(quick("local"), material / currency, "material in supplier currency")
        layout()

    copper, cny, twd, pp = map(growth, ("comex_hg_t", "cny_usd", "twd_usd", "dce_pp"))
    result(copper, cny)
    quick("material").select_option("pp")
    result(pp * cny, cny)
    quick("pair").select_option("EUR")
    pair(quick("pair"), "CNY", "EUR")
    page.wait_for_load_state("networkidle")
    ecb = load("quick_fx")["rates"]
    fx = {code: ratio(ecb[code], start, end) for code in ("EUR", "ILS", "PLN")}
    result(pp * cny, cny, fx["EUR"])
    quick("pair").select_option("ILS")
    result(pp * cny, cny, fx["ILS"])
    page.reload(wait_until="networkidle")
    quick("local").wait_for()
    assert quick("material").input_value() == "pp"
    assert quick("country").input_value() == "cn"
    pair(quick("pair"), "CNY", "ILS")
    period("3M")
    result(pp * cny, cny, fx["ILS"])
    quick("material").select_option("copper")
    for country, code in (("tw", "TWD"), ("il", "ILS"), ("de", "EUR"), ("gr", "EUR"),
                          ("it", "EUR"), ("pl", "PLN"), ("cn", "CNY")):
        quick("country").select_option(country)
        pair(quick("pair"), code)
        result(copper, {"CNY": cny, "TWD": twd, **fx}[code])
    period("CUSTOM")
    quick("from").fill("2025-02-03")
    quick("to").fill("2025-02-01")
    quick("error").wait_for()
    assert not quick("local").is_visible() or "%" not in quick("local").inner_text()
    quick("from").fill(start)
    quick("to").fill(end)
    result(copper, cny)
    normalized_plot()
    quick("country").select_option("il")
    page.goto(base+"#copper-china")
    page.wait_for_url(base+"#supplier")
    page.goto(base+"#supplier-details", wait_until="networkidle")
    assert quick("country").input_value()=="cn" and quick("material").input_value()=="copper"
    assert loc('#qc-ranges [data-r="3M"]').get_attribute("aria-pressed")=="true"
    pair(quick("pair"),"CNY")
    result(copper,cny)
    quick("advanced").click()
    page.wait_for_url(base + "#calculator")
    loc("#lb-toggle").wait_for()
    layout()
    page.close()
    assert not errors, errors


def run(browser, base, label, options):
    context = browser.new_context(service_workers="block", **options)
    try:
        exercise(context, base)
    finally:
        context.close()
    print("PASS quick", label, "home, periods, chart, copper, currencies, PP, reload, bad dates and calculator")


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

