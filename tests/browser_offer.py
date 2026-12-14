"""Check the public supplier offer with source observations and Decimal arithmetic.

Run python tests/browser_offer.py [--live] [--webkit].
Fresh contexts only. No real supplier inputs or personal links are needed.
"""
import argparse
from datetime import date
from decimal import Decimal as D, ROUND_HALF_UP
import json
import re
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from browser_labor import normalized, site
from browser_quick import quarter_ago


def mean(rows, year):
    observed = {r["date"]: r["value"] for r in rows if r["date"][:4] == year}
    assert len({d[:7] for d in observed}) == 12
    return sum(observed.values(), D(0)) / len(observed)


def daily_change(rows, end):
    def last(day):
        return next(r["value"] for r in reversed(rows) if r["date"] <= day)
    return last(end) / last(quarter_ago(end)) - 1


def annual_cost(copper, cny, series, start, end):
    wages = {r["period"]: r["value"] for r in series["cn"]["rows"]}
    usd_material = mean(copper, end) / mean(copper, start)
    local_wages = wages[end] / wages[start]
    conversion = mean(cny, end) / mean(cny, start)
    return D(".60") * (usd_material - 1) + D(".20") * (local_wages * conversion - 1)


def check_number(field, ratio, label):
    field.wait_for()
    expected = (ratio * 100).quantize(D(".01"), rounding=ROUND_HALF_UP)
    nums = re.findall(r"[+-]?\d+(?:\.\d+)?", normalized(field))
    assert nums and D(nums[0]) == expected, (label, str(expected), nums)


def exercise(context, base):
    errors, replies = [], {}
    editing = False
    paths = {urlsplit(base).path + f"data/{name}.json": name
             for name in ("latest", "comex_hg_t", "cny_usd", "labor")}

    def intercept(route):
        request = route.request
        if (editing or request.method != "GET" or request.post_data is not None
                or not request.url.startswith(base)):
            errors.append("unexpected network request")
            return route.abort()
        return route.continue_()

    def capture(response):
        name = paths.get(urlsplit(response.url).path)
        if name:
            replies[name] = response

    def load(name):
        r = replies[name]
        assert r.ok, name
        return json.loads(r.body(), parse_float=D, parse_int=D)

    context.set_default_timeout(12000)
    context.route("**/*", intercept)
    page = context.new_page()
    page.on("pageerror", lambda _: errors.append("script"))
    page.on("websocket", lambda _: errors.append("socket"))
    page.on("response", capture)
    q = lambda k: page.locator("#qc-" + k)
    lci, country = q("lci"), q("country")
    demand, material, labor = q("demand"), q("mw"), q("lw")
    start, end = q("lfrom"), q("lto")
    total, gap = q("total"), q("gap")

    def layout():
        assert not errors, errors
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "overflow"

    def absent(field):
        assert not field.is_visible() or not re.search(r"\d", normalized(field))

    def no_result():
        absent(total)
        absent(gap)

    def check_result(ratio, request=D(".06")):
        check_number(total, ratio, "weighted USD")
        if request is not None:
            check_number(gap, request - ratio, "request minus estimate (points)")
            assert q("outcome").is_visible() and normalized(q("outcome"))
        else:
            absent(gap)
        layout()

    def check_local(code):
        rows = series[code]["rows"]
        samples = {r["period"]: r["value"] for r in rows}
        a, b = start.input_value(), end.input_value()
        assert b == rows[-1]["period"] and a == str(int(b[:4]) - 1) + b[4:], (code, a, b)
        check_number(q("labor-change"), samples[b] / samples[a] - 1, code)
        source = normalized(q("labor-source")).upper()
        tags = {"cn": ("NBS",), "il": ("למ״ס", 'למ"ס', "CBS"), "tw": ("NDC",)}
        assert any(tag in source for tag in tags.get(code, ("EUROSTAT",))), (code, source)
        layout()
        return a, b

    page.goto(base + "#supplier-details", wait_until="networkidle")
    demand.wait_for()
    copper = load("comex_hg_t")["rows"]
    cny = load("cny_usd")["rows"]
    series = load("labor")["series"]
    last = max(r["last"] for r in load("latest")["series"].values() if not r.get("internal"))
    daily = D(".60") * daily_change(copper, last)
    assert q("basis").input_value() == "comex_hg_t"
    assert country.input_value() == "cn" and q("pair").input_value() == "USD"
    assert demand.input_value() == "" and not lci.is_checked()
    no_result()
    editing = True
    price = f"{copper[-1]['value']:.2f}"
    day = date.fromisoformat(copper[-1]["date"]).strftime("%d.%m.%Y")
    summary = normalized(q("last")).replace(",", "")
    assert day in summary and price in summary, summary
    catalog = q("catalog")
    catalog.locator("summary").click()
    for key in ("comex_hg_t", "dce_pp"):
        pick = catalog.locator(f'[data-pick="{key}"]')
        assert pick.is_visible() and pick.is_enabled(), key
    assert catalog.locator("[data-pick]:disabled").count() > 0
    layout()
    catalog.locator("summary").click()

    demand.fill("6")
    assert material.input_value() == ""
    no_result()
    material.fill("60")
    check_result(daily)
    demand.fill("0")
    check_result(daily, D(0))
    demand.fill("-1")
    no_result()
    demand.fill("6")
    check_result(daily)

    lci.check()
    assert labor.input_value() == ""
    no_result()
    a, b = check_local("cn")
    expected = annual_cost(copper, cny, series, a, b)
    labor.fill("20")
    check_result(expected)
    labor.fill("41")
    no_result()
    labor.fill("20")
    demand.fill("")
    check_result(expected, None)
    demand.fill("6")
    check_result(expected)

    editing = False
    page.reload(wait_until="networkidle")
    editing = True
    assert lci.is_checked() and (start.input_value(), end.input_value()) == (a, b)
    assert [x.input_value() for x in (demand, material, labor)] == ["6", "60", "20"]
    check_result(expected)
    lci.uncheck()
    assert page.locator('#qc-ranges [data-r="3M"]').get_attribute("aria-pressed") == "true"
    check_result(daily)
    lci.check()
    labor.fill("20")
    for code in ("il", "gr", "de", "tw"):
        country.select_option(code)
        assert labor.input_value() == "", code
        no_result()
        check_local(code)
        material.fill("60")
        demand.fill("6")
        labor.fill("20")
        total.wait_for()
        assert "%" in normalized(total), code
        if code == "de":
            rows = series[code]["rows"]
            breaks = [i for i, r in enumerate(rows) if i > 0 and "b" in r.get("status", "")]
            if breaks:
                prior = rows[breaks[-1] - 1]["period"]
                choice = start.locator(f'option[value="{prior}"]')
                if choice.count() and choice.is_enabled():
                    start.select_option(prior)
                    no_result()
        layout()
    page.close()
    assert not errors, errors


def run(browser, base, label, options):
    context = browser.new_context(service_workers="block", **options)
    try:
        exercise(context, base)
    finally:
        context.close()
    print("PASS offer", label, "catalog, daily/annual costs, gap, LCI, privacy, reload and countries")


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

