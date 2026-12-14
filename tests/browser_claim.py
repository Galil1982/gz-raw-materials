"""Exercise the simple repeat-increase screen with disposable supplier examples.

The market oracle uses actual public observations, independently of page helpers.
All price percentages and product prices below are synthetic test inputs.
Run python tests/browser_claim.py [--live] [--webkit].
"""
import argparse
from datetime import date, datetime, timedelta
from decimal import Decimal as D, ROUND_HALF_UP
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from playwright.sync_api import expect, sync_playwright

from browser_labor import normalized, site


def number(field, expected, label, percent=True):
    field.wait_for()
    text = normalized(field).replace(",", "")
    values = re.findall(r"[+-]?\d+(?:\.\d+)?", text)
    rounded = (expected * (D(100) if percent else D(1))).quantize(D(".01"), rounding=ROUND_HALF_UP)
    assert values and D(values[0]) == rounded, (label, str(rounded), text)


def exercise(context, base, label):
    issues, replies = [], {}
    locked = False
    wanted = {urlsplit(base).path + f"data/{key}.json": key for key in ("latest", "comex_hg_t", "jtgroup", "labor")}

    def restrict(route):
        request = route.request
        static_icon = request.url == base + "app/icon-192.png"
        # Chromium may re-request its unchanged favicon after a hash navigation.
        # Only this exact static URL is permitted while the input form is locked.
        if (locked and not static_icon) or request.method != "GET" or request.post_data is not None or not request.url.startswith(base):
            issues.append("unexpected network request: " + request.method + " " + urlsplit(request.url).path + " (" + request.resource_type + ")")
            return route.abort()
        return route.continue_()

    def record(response):
        key = wanted.get(urlsplit(response.url).path)
        if key:
            replies[key] = response

    context.route("**/*", restrict)
    context.set_default_timeout(15000)
    page = context.new_page()
    page.on("response", record)
    page.on("pageerror", lambda _: issues.append("script"))
    page.on("websocket", lambda _: issues.append("socket"))
    page.goto(base + "#home", wait_until="networkidle")
    loc = page.locator
    c = lambda key: loc("#claim-" + key)

    def payload(key):
        response = replies[key]
        assert response.ok
        return json.loads(response.body(), parse_float=D, parse_int=D)

    copper = payload("comex_hg_t")["rows"]
    end = max(row["last"] for row in payload("latest")["series"].values() if not row.get("internal"))
    earlier, previous = copper[-180]["date"], copper[-120]["date"]
    china_labor = payload("labor")["series"]["cn"]
    assert china_labor["status"] == "ok", "the CN labor oracle is unavailable"
    latest_labor = max(china_labor["rows"], key=lambda row: row["period"])
    prior_labor_period = str(int(latest_labor["period"]) - 1)
    prior_labor = next(row for row in china_labor["rows"] if row["period"] == prior_labor_period)
    labor_change = latest_labor["value"] / prior_labor["value"] - 1

    def last_value(day):
        return next(row["value"] for row in reversed(copper) if row["date"] <= day)

    def change(start):
        return last_value(end) / last_value(start) - 1

    def layout():
        assert not issues, issues
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "horizontal overflow"

    def increase_layout():
        boxes = {key: c(key).bounding_box() for key in ("previous-date", "previous-percent", "requested-percent")}
        assert all(boxes.values()), (label, "increase fields are not visible", boxes)
        dated, accepted, requested = (boxes[key] for key in ("previous-date", "previous-percent", "requested-percent"))
        assert abs(dated["y"] - accepted["y"]) <= 2, (label, "previous date and percent are not on the same row", boxes)
        assert accepted["x"] + accepted["width"] <= dated["x"] + 1, (label, "previous fields overlap or lost RTL order", boxes)
        assert requested["y"] > max(dated["y"] + dated["height"], accepted["y"] + accepted["height"]), (label, "new request is not below the previous increase", boxes)
        layout()

    def checked(instrument):
        stamp = payload("latest")["series"][instrument].get("collected_at")
        if not stamp:
            return "שעת הבדיקה אינה זמינה"
        time = datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone(ZoneInfo("Asia/Jerusalem"))
        return "נבדק: " + time.strftime("%d.%m.%Y, %H:%M") + " · שעון ישראל"

    def graph_ready(instrument, symbol):
        # The hash changes before its hashchange handler renders the graph.
        # Wait for the selected quote, not just the URL or an attached empty node.
        page.wait_for_url(base + "#prices")
        prefix = f"{label}: graph for {instrument}"
        expect(loc("#prices"), prefix + " did not become visible").to_be_visible(timeout=15000)
        expect(loc("#pr-index"), prefix + " has the wrong selected instrument").to_have_value(instrument, timeout=15000)
        expect(loc("#pr-title"), prefix + " has the wrong title").to_contain_text(symbol, timeout=15000)
        last_day = date.fromisoformat(payload("latest")["series"][instrument]["last"]).strftime("%d.%m.%Y")
        expect(loc("#pr-sub"), prefix + " has the wrong observation date").to_contain_text("נתון אחרון " + last_day, timeout=15000)
        expect(loc("#pr-checked"), prefix + " has the wrong checked timestamp").to_have_text(checked(instrument), timeout=15000)

    def choose(instrument, query):
        c("instrument-search").fill(query)
        row = loc(f'#claim-instrument [data-instrument="{instrument}"]')
        assert row.is_visible() and row.is_enabled(), instrument
        row.click()
        assert not c("instrument-search-results").is_visible()

    # The public home search exposes the full stock name and its actual share quote.
    home_search = loc("#home-instruments-search")
    home_search.fill("601609")
    home_stock = loc('#home-instruments [data-instrument="jtgroup"]')
    assert home_stock.is_visible() and home_stock.is_enabled()
    quote = payload("jtgroup")["rows"][-1]
    assert "Ningbo Jintian Copper" in home_stock.inner_text()
    assert "601609.SS" in home_stock.inner_text()
    assert "יואן למניה" in home_stock.inner_text()
    assert date.fromisoformat(quote["date"]).strftime("%d.%m.%Y") in home_stock.inner_text()
    number(home_stock.locator(".instrument-value strong"), quote["value"], "public stock quote", percent=False)
    expect(home_stock.locator(".quote-checked"), label + ": stock search checked timestamp").to_have_text(checked("jtgroup"), timeout=15000)
    assert home_stock.locator(".quote-checked").evaluate("el => parseFloat(getComputedStyle(el).fontSize)") >= 14
    layout()
    home_stock.click()
    graph_ready("jtgroup", "601609.SS")
    selected_home = loc("#home-instruments .instrument-selected")
    expect(selected_home, label + ": stock selection changed while opening its graph").to_contain_text("601609.SS", timeout=15000)
    number(selected_home.locator(".instrument-price"), quote["value"], "selected stock quote survives graph route", percent=False)
    expect(loc("#home-supplier-options"), label + ": stock showed unrelated supplier controls").to_be_hidden(timeout=15000)
    expect(loc("#home-preview"), label + ": stock showed a material cost preview").to_be_hidden(timeout=15000)
    loc("#home-price").click()
    graph_ready("jtgroup", "601609.SS")
    # Cards remain synchronized when the graph is already open and no hash event fires.
    loc('#home-tiles [data-id="comex_hg_t"]').click()
    graph_ready("comex_hg_t", "HG=F")
    expect(selected_home, label + ": an already-open graph kept a different home card").to_contain_text("COMEX Copper Futures", timeout=15000)
    expect(loc("#home-supplier-options")).to_be_visible()
    loc('#home-tiles [data-id="jtgroup"]').click()
    graph_ready("jtgroup", "601609.SS")
    expect(selected_home).to_contain_text("601609.SS")
    expect(loc("#home-supplier-options")).to_be_hidden()
    expect(loc('#home-tiles [data-id="jtgroup"] .quote-checked'), label + ": stock tile checked timestamp").to_have_text(checked("jtgroup"), timeout=15000)

    # MCU has one latest-price choice. A locked source never switches to another one.
    page.goto(base + "#home", wait_until="networkidle")
    for query in ("MCU", "COOPER MCU", "Copper MCU3"):
        home_search.fill(query)
        assert loc("#home-instruments-search-results [data-instrument]").count() == 1
        close = loc('#home-instruments [data-instrument="lme_cu_close"]')
        assert close.is_visible()
        assert "נחושת · Copper (MCU)" in close.inner_text()
        assert "מחיר אחרון" in close.inner_text()
        assert "סגירה" not in close.inner_text() and "ייחוס" not in close.inner_text()
        mcu_available = close.is_enabled()
        if not mcu_available:
            assert "המחיר אינו פתוח בדפדפן הזה" in close.inner_text()
    layout()
    # A material quote has an explicit action to its graph as well as the supplier path.
    home_search.fill("COMEX")
    loc('#home-instruments [data-instrument="comex_hg_t"]').click()
    expect(selected_home, label + ": material selection did not replace the stock").to_contain_text("COMEX Copper Futures", timeout=15000)
    expect(loc("#home-supplier-options"), label + ": material did not restore supplier controls").to_be_visible(timeout=15000)
    expect(loc("#home-preview"), label + ": material did not restore its comparison preview").to_be_visible(timeout=15000)
    loc("#home-price").click()
    graph_ready("comex_hg_t", "HG=F")
    page.goto(base + "#supplier", wait_until="networkidle")
    c("previous-date").wait_for()
    assert not c("previous-date").input_value()
    assert not c("previous-percent").input_value()
    assert not c("requested-percent").input_value()
    assert not c("weighted-result").is_visible()
    assert not c("open-cost").is_visible()
    increase_layout()
    for key in ("labor-title", "labor-status", "labor-latest", "labor-source"):
        expect(c(key), label + ": missing visible labor context " + key).to_be_visible()
    c("show-result").click()
    assert c("answer").evaluate("el => el === document.activeElement"), "result action did not focus the answer"
    assert "הזן" in normalized(c("outcome")), "an empty form produced a completed result"

    # A stock stays searchable, with its own share price and a cost-model boundary.
    c("instrument-search").fill("601609")
    stock = loc('#claim-instrument [data-instrument="jtgroup"]')
    assert stock.is_visible() and not stock.is_enabled()
    assert "למניה" in stock.inner_text()
    choose("comex_hg_t", "COMEX")
    c("country").select_option("cn")
    c("currency").select_option("USD")
    locked = True
    c("previous-date").fill(previous)
    c("previous-percent").fill("3")
    c("requested-percent").fill("5")
    number(c("requested"), D(".05"), "current request is distinct from cumulative increases")
    number(c("total"), D(".0815"), "successive price changes")
    number(c("market"), change(previous), "material change since previous rise")
    expect(c("price-path"), label + ": synthetic base-100 prices should not be displayed").to_be_hidden()
    expect(c("price-path-note")).to_be_hidden()
    assert not c("weighted-result").is_visible()
    assert c("previous-date").input_value() == previous
    increase_layout()

    # Annual wage publications retain their own source periods. For the shipped
    # 2026 review, the latest CN observation is 2025, not a change during 2026.
    expect(c("labor-title")).to_have_text("כוח אדם · סין")
    expect(c("labor-latest")).to_contain_text(latest_labor["period"] + " לעומת " + prior_labor["period"])
    number(c("labor-latest").locator("bdi"), labor_change, "CN annual wage change from independent source rows")
    expect(c("labor-source").locator("a")).to_have_text(china_labor["label"])
    expect(c("labor-source").locator("a")).to_have_attribute("href", latest_labor["source"])
    expect(c("labor-source")).to_contain_text("מוצג כרקע ואינו נכלל")
    labor_period_end = date(int(latest_labor["period"]), 12, 31)
    if labor_period_end < date.fromisoformat(previous):
        expect(c("labor-status")).to_contain_text("קודם לתקופת הבדיקה שבחרת")
    elif labor_period_end < date.fromisoformat(end):
        expect(c("labor-status")).to_contain_text("אין נתוני עבודה שמכסים את סוף תקופת הבדיקה")
    else:
        expect(c("labor-status")).to_contain_text("אינו נכלל בחישוב המחיר")
    c("show-result").click()
    assert c("answer").evaluate("el => el === document.activeElement"), "result action lost keyboard focus"
    assert c("answer").evaluate("el => { const r=el.getBoundingClientRect(); return r.top>=0 && r.top<innerHeight; }"), "result is outside the viewport"
    assert c("previous-percent").input_value() == "3" and c("requested-percent").input_value() == "5"
    layout()

    c("open-cost").click()
    assert c("cost-detail").get_attribute("open") is not None, "cost action did not open the details"
    assert c("weight").evaluate("el => el === document.activeElement"), "cost action did not focus the required weight"
    assert c("open-cost").get_attribute("aria-expanded") == "true"
    c("weight").fill("60")
    assert not c("weighted-result").is_visible(), "a previous price reset was assumed"
    c("settled").check()
    incremental = D(".6") * change(previous)
    number(c("expected"), incremental, "new base does not subtract the prior grant")
    number(c("market"), incremental, "primary estimate uses the entered product cost weight")
    expect(c("market-label")).to_have_text("האומדן למחיר המוצר")
    number(c("requested"), D(".05"), "weighted estimate does not change the supplier request")
    number(c("gap"), D(".05") - incremental, "gap in percentage points")
    number(c("total"), D(".0815"), "sum is independent of cost model")
    loc(".claim-small-detail > summary").click()
    c("current-price").fill("206")
    expect(c("price-path")).to_be_visible()
    assert "200.00" in normalized(c("price-path")) and "216.30" in normalized(c("price-path"))
    c("current-price").fill("")
    expect(c("price-path"), label + ": clearing a real price restored a synthetic price path").to_be_hidden()
    number(c("total"), D(".0815"), "clearing the optional price preserves the compounded percentages")
    c("current-price").fill("206")
    expect(c("price-path")).to_be_visible()
    layout()
    if label.startswith("Chrome "):
        directory = Path("/tmp/claim-screenshots")
        directory.mkdir(parents=True, exist_ok=True)
        suffix = label.removeprefix("Chrome ")
        page.screenshot(path=str(directory / f"claim-chrome-{suffix}.png"), full_page=True)
        c("answer").screenshot(path=str(directory / f"claim-result-chrome-{suffix}.png"))

    # The original-cost comparison divides by the already accepted price factor.
    c("basis").select_option("original")
    assert not c("weighted-result").is_visible()
    c("original-date").fill(earlier)
    original = (1 + D(".6") * change(earlier)) / D("1.03") - 1
    number(c("expected"), original, "original baseline accounts for prior grant once")
    number(c("market"), original, "primary original-basis estimate matches the weighted calculation")
    number(c("gap"), D(".05") - original, "original baseline gap")
    assert c("previous-date").input_value() == previous
    assert c("original-date").input_value() == earlier

    # Price arithmetic stays available when a market comparison cannot be made.
    c("previous-date").fill((date.fromisoformat(end) + timedelta(days=1)).isoformat())
    assert not c("weighted-result").is_visible()
    assert c("market-error").is_visible()
    assert not c("open-cost").is_visible(), "cost action offered a calculation without a valid market period"
    number(c("total"), D(".0815"), "cumulative prices survive an invalid market period")
    c("previous-date").fill(previous)
    c("basis").select_option("last_agreed")
    assert not c("settled").is_checked()
    c("settled").check()
    number(c("expected"), incremental, "restored valid period")
    c("weight").fill("101")
    assert not c("weighted-result").is_visible()
    c("weight").fill("60")
    number(c("expected"), incremental, "valid weight restored")
    assert "200.00" in normalized(c("price-path")) and "216.30" in normalized(c("price-path"))
    layout()

    # Browser-local state survives reopening. Neither dates nor a settled basis reset.
    locked = False
    page.reload(wait_until="networkidle")
    c("previous-date").wait_for()
    assert c("previous-date").input_value() == previous
    assert c("previous-percent").input_value() == "3"
    assert c("requested-percent").input_value() == "5"
    assert c("settled").is_checked()
    loc("#claim-cost-detail > summary").click()
    number(c("expected"), incremental, "preserved browser-local scenario")
    number(c("total"), D(".0815"), "preserved cumulative request")
    locked = True

    # Changing the material preserves the entered dates and requests.
    choose("dce_pp", "PP0")
    assert c("previous-date").input_value() == previous
    assert c("previous-percent").input_value() == "3"
    assert c("requested-percent").input_value() == "5"
    assert not c("weight").input_value()
    assert not c("settled").is_checked()
    number(c("total"), D(".0815"), "new material preserves price history")
    choose("comex_hg_t", "COMEX")
    number(c("market"), change(previous), "returning to the exact source")

    # Detailed analysis starts with the same source and dates, without an annual jump.
    c("details-link").click()
    page.wait_for_url(base + "#supplier-details")
    loc("#qc-basis").wait_for()
    assert loc("#qc-basis").input_value() == "comex_hg_t"
    assert loc("#qc-from").input_value() == previous
    assert loc("#qc-to").input_value() == end
    assert not loc("#qc-lci").is_checked()
    assert loc("#qc-demand").input_value() == ""
    assert loc("#qc-mw").input_value() == ""
    assert not loc("#qc-total").is_visible()
    layout()

    # Opening labor is intentional and must clear stale demands and weights.
    # The ordinary detailed-analysis link keeps labor off.
    loc("#qc-demand").fill("12")
    loc("#qc-mw").fill("70")
    loc("#qc-lci").check()
    loc("#qc-lw").fill("20")
    loc('#tabs [data-view="supplier"]').click()
    expect(c("labor-link")).to_be_visible()
    saved_before_labor = page.evaluate("localStorage.getItem('gz_claim')")
    c("labor-link").click()
    page.wait_for_url(base + "#supplier-details")
    expect(loc("#qc-lci"), label + ": labor link did not enable the labor benchmark").to_be_checked()
    expect(loc("#qc-labor-settings")).to_be_visible()
    expect(loc("#qc-lto")).to_have_value(latest_labor["period"])
    expect(loc("#qc-lfrom")).to_have_value(prior_labor["period"])
    for key in ("demand", "mw", "lw"):
        expect(loc("#qc-" + key), label + ": labor link retained stale " + key).to_have_value("")
    expect(loc("#qc-total")).to_be_hidden()
    assert page.evaluate("localStorage.getItem('gz_claim')") == saved_before_labor, "labor review changed the saved repeat-increase scenario"
    loc('#tabs [data-view="supplier"]').click()
    c("details-link").click()
    expect(loc("#qc-lci"), label + ": ordinary details inherited the labor toggle").not_to_be_checked()
    for key in ("demand", "mw", "lw"):
        expect(loc("#qc-" + key)).to_have_value("")
    expect(loc("#qc-total")).to_be_hidden()
    layout()

    # Simulate a saved scenario from the older reference-price picker. Migration
    # must preserve dates/raises and clear assumptions tied to the previous source.
    page.evaluate("""() => {
        const previous = JSON.parse(localStorage.getItem('gz_claim'));
        localStorage.setItem('gz_claim', JSON.stringify({
            ...previous, id: 'lme_cu_3m', weight: '60', settled: true
        }));
    }""")
    locked = False
    page.goto(base + "#supplier", wait_until="networkidle")
    page.reload(wait_until="networkidle")
    c("previous-date").wait_for()
    assert c("previous-date").input_value() == previous
    assert c("previous-percent").input_value() == "3"
    assert c("requested-percent").input_value() == "5"
    assert c("original-date").input_value() == earlier
    assert not c("weight").input_value() and not c("settled").is_checked()
    assert page.evaluate("JSON.parse(localStorage.getItem('gz_claim')).id") == "lme_cu_close"
    assert "נחושת · Copper (MCU)" in loc("#claim-instrument .instrument-selected").inner_text()
    number(c("total"), D(".0815"), "source migration preserves the user's price history")
    if not mcu_available:
        assert c("market-error").is_visible()
        assert not c("weighted-result").is_visible()
    layout()

    # An explicit material change in detailed analysis must not leave the old
    # material card above a comparison for a different product on the home page.
    saved_claim = page.evaluate("localStorage.getItem('gz_claim')")
    page.goto(base + "#home", wait_until="networkidle")
    home_search.fill("COMEX")
    loc('#home-instruments [data-instrument="comex_hg_t"]').click()
    expect(selected_home, label + ": material regression did not start from COMEX").to_contain_text("COMEX Copper Futures", timeout=15000)
    if loc(".home-full").get_attribute("open") is None:
        loc(".home-full > summary").click()
    loc('.home-full a[href="#supplier-details"]').click()
    expect(loc("#qc-material"), label + ": detailed analysis did not start with copper").to_have_value("copper", timeout=15000)
    loc("#qc-material").select_option("pp")
    expect(loc("#qc-basis"), label + ": detailed material change did not select PP0").to_have_value("dce_pp", timeout=15000)
    loc('#tabs a[data-view="home"]').click()
    expect(selected_home, label + ": home kept an old material card after the explicit PP change").to_contain_text("PP0", timeout=15000)
    expect(loc("#home-preview-summary"), label + ": home comparison disagrees with the PP card").to_contain_text("מחיר הפוליפרופילן", timeout=15000)
    expect(loc("#home-preview-source"), label + ": home preview uses a different source than PP0").to_contain_text("PP0", timeout=15000)
    assert page.evaluate("localStorage.getItem('gz_claim')") == saved_claim, "browsing materials changed the saved supplier scenario"
    layout()
    page.close()


def run(browser, base, label, options):
    context = browser.new_context(service_workers="block", timezone_id="America/New_York", **options)
    try:
        exercise(context, base, label)
    finally:
        context.close()
    print("PASS repeat claim", label, "exact instruments, compound prices, both cost bases, missing data, local privacy and persistence")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--webkit", action="store_true")
    args = parser.parse_args()
    if not __debug__:
        raise SystemExit("Assertions required")
    with site(args.live) as base, sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True)
        for width, height in ((320, 812), (390, 844), (1440, 960)):
            run(chrome, base, f"Chrome {width}x{height}", {"viewport": dict(width=width, height=height)})
        chrome.close()
        if args.webkit:
            webkit = pw.webkit.launch(headless=True)
            run(webkit, base, "WebKit iPhone 13 viewport", pw.devices["iPhone 13"])
            webkit.close()


if __name__ == "__main__":
    main()
