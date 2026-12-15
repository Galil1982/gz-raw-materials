"""Exercise a new supplier request since the previous update date.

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


def number(field, expected, label, percent=True, places=2):
    field.wait_for()
    text = normalized(field).replace(",", "")
    values = re.findall(r"[+-]?\d+(?:\.\d+)?", text)
    rounded = (expected * (D(100) if percent else D(1))).quantize(D(1).scaleb(-places), rounding=ROUND_HALF_UP)
    assert values and D(values[0]) == rounded, (label, str(rounded), text)


def exercise(context, base, label):
    issues, replies = [], {}
    locked = False
    wanted = {urlsplit(base).path + f"data/{key}.json": key for key in ("latest", "comex_hg_t", "jtgroup", "cny_usd", "twd_usd", "labor")}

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

    def open_detail(key):
        detail = c(key)
        expect(detail).to_be_visible()
        if detail.get_attribute("open") is None:
            detail.locator(":scope > summary").click()

    def price_step(current=D("206"), request=D(".05")):
        expect(c("price-path")).to_be_visible()
        cells = c("price-path").locator(":scope > div")
        expect(cells, label + ": the price path reconstructed an earlier price").to_have_count(2)
        number(cells.nth(0).locator("strong"), current, "current product price", percent=False)
        number(cells.nth(1).locator("strong"), current * (1 + request), "only the new request changes the current price", percent=False)

    def result_snapshot():
        result = {key: normalized(c(key)) for key in ("requested", "market", "market-label", "market-period", "outcome", "result-note", "scope")}
        result["state"] = c("answer").get_attribute("data-state")
        result["prices"] = normalized(c("price-path")) if c("price-path").is_visible() else None
        return result

    def history_is_informational(expected, with_price=False):
        baseline = None
        for history in ("3", "17", ""):
            c("previous-percent").fill(history)
            expect(c("previous-percent")).to_have_value(history)
            expect(c("previous-date")).to_have_value(previous)
            number(c("requested"), D(".05"), "previous history does not change the new request")
            number(c("market"), expected, "previous history does not change the since-date estimate")
            if with_price:
                price_step()
            now = result_snapshot()
            if baseline is None:
                baseline = now
            else:
                assert now == baseline, (label, "historical percentage changed the current result", history, baseline, now)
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

    def picker_results(container, expected_ids):
        picker = loc("#" + container)
        results = loc("#" + container + "-search-results")
        rows = results.locator("[data-instrument]")
        expect(results, label + ": picker search did not open").to_be_visible()
        expect(rows, label + ": picker count includes unavailable or unrelated quotes").to_have_count(len(expected_ids))
        actual = rows.evaluate_all("rows => rows.map(row => row.dataset.instrument)")
        assert set(actual) == set(expected_ids), (label, container, "unexpected available quotes", actual, sorted(expected_ids))
        expect(results.locator("[data-instrument]:disabled"), label + ": a disabled result was still displayed").to_have_count(0)
        status = picker.locator("#" + container + "-search-status")
        expect(status).to_be_visible()
        if not expected_ids:
            expect(status).to_contain_text("לא נמצא")
        else:
            expect(status).to_have_text("נמצא מדד אחד." if len(expected_ids) == 1 else f"{len(expected_ids)} מדדים נמצאו.")
        return rows

    public_quotes = {"comex_hg", "comex_hg_t", "dce_pp", "cny_usd", "twd_usd", "jtgroup"}
    public_materials = {"comex_hg", "comex_hg_t", "dce_pp"}
    mcu_aliases = ("MCU", "MCU3", "COOPER", "COOPER MCU", "Copper MCU3", "LME Copper 3 Month")
    home_search = loc("#home-instruments-search")
    selected_home = loc("#home-instruments .instrument-selected")
    expect(selected_home).to_be_visible()
    initial_selection = selected_home.text_content()
    initial_home = page.evaluate("localStorage.getItem('gz_homeInstrument')")
    home_search.fill("")
    picker_results("home-instruments", public_quotes)
    home_search.press("Enter")
    expect(selected_home, label + ": an empty search silently changed the selected quote").to_have_text(initial_selection)
    assert page.evaluate("localStorage.getItem('gz_homeInstrument')") == initial_home

    # Home retains working FX quotes with their own unit, date and checked time.
    for instrument, query in (("cny_usd", "CNY"), ("twd_usd", "TWD")):
        home_search.fill(query)
        picker_results("home-instruments", {instrument})
        row = loc(f'#home-instruments [data-instrument="{instrument}"]')
        expect(row).to_be_enabled()
        quote = payload(instrument)["rows"][-1]
        number(row.locator(".instrument-value strong"), quote["value"], "public FX quote", percent=False, places=8)
        expect(row).to_contain_text(query + "/USD")
        expect(row).to_contain_text(date.fromisoformat(quote["date"]).strftime("%d.%m.%Y"))
        expect(row.locator(".quote-checked")).to_have_text(checked(instrument))

    # The public home search exposes the full stock name and its actual share quote.
    home_search.fill("601609")
    picker_results("home-instruments", {"jtgroup"})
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

    # An unopened MCU source is absent under every alias, with no substitute.
    page.goto(base + "#home", wait_until="networkidle")
    saved_home = page.evaluate("localStorage.getItem('gz_homeInstrument')")
    for query in mcu_aliases:
        home_search.fill(query)
        picker_results("home-instruments", set())
        home_search.press("Enter")
        expect(selected_home).to_contain_text("601609.SS")
        assert page.evaluate("localStorage.getItem('gz_homeInstrument')") == saved_home
    for query, expected_ids in (("Copper", {"comex_hg", "comex_hg_t", "jtgroup"}), ("נחושת", {"comex_hg", "comex_hg_t"})):
        home_search.fill(query)
        picker_results("home-instruments", expected_ids)
        expect(loc('#home-instruments [data-instrument="lme_cu_close"]')).to_have_count(0)
        expect(loc('#home-instruments [data-instrument="lme_cu_3m"]')).to_have_count(0)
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
    for retired in ("total", "total-note", "basis", "settled", "original-date", "weighted-result", "expected", "gap", "open-cost"):
        expect(c(retired), label + ": a retired calculation remains in the simple form").to_have_count(0)
    assert c("cost-detail").get_attribute("open") is None
    expect(c("cost-detail").locator(":scope > summary")).to_contain_text("פרטי מוצר")
    assert c("labor-detail").get_attribute("open") is None
    for key in ("labor-title", "labor-period"):
        expect(c(key), label + ": missing compact labor summary " + key).to_be_visible()
    for key in ("labor-status", "labor-latest", "labor-source", "labor-link"):
        expect(c(key), label + ": labor details did not start collapsed " + key).to_be_hidden()
    increase_layout()
    c("show-result").click()
    assert c("answer").evaluate("el => el === document.activeElement"), "result action did not focus the answer"
    assert "הזן" in normalized(c("outcome")), "an empty form produced a completed result"

    # Supplier search contains available materials only, never FX, stocks or locks.
    c("instrument-search").fill("")
    picker_results("claim-instrument", public_materials)
    for query in (*mcu_aliases, "601609", "Jintian", "CNY", "RMB", "TWD", "NTD"):
        c("instrument-search").fill(query)
        picker_results("claim-instrument", set())
    choose("comex_hg_t", "COMEX")
    c("country").select_option("cn")
    c("currency").select_option("USD")
    locked = True
    c("previous-date").fill(previous)
    c("previous-percent").fill("3")
    c("requested-percent").fill("5")
    number(c("requested"), D(".05"), "only the new request is assessed")
    number(c("market"), change(previous), "material change since previous rise")
    expect(c("price-path"), label + ": synthetic base-100 prices should not be displayed").to_be_hidden()
    expect(c("price-path-note")).to_be_hidden()
    expect(c("scope")).to_be_visible()
    expect(c("scope")).to_contain_text("חומר")
    expect(c("scope")).to_contain_text("כוח אדם ויתר העלויות אינם כלולים")
    if change(previous) <= 0:
        expect(c("outcome"), label + ": a falling material only reported its direction, without addressing the request").to_contain_text("לא תומך")
        expect(c("outcome")).to_contain_text("5.00%")
    elif change(previous) < D(".05"):
        expect(c("outcome")).to_contain_text("אינה מסבירה את מלוא הבקשה")
        expect(c("outcome")).to_contain_text("5.00%")
    else:
        expect(c("outcome")).to_contain_text("גובה העלייה במוצר עדיין לא מאומת")
    expect(c("result-note")).to_contain_text(date.fromisoformat(previous).strftime("%d.%m.%Y"))
    history_is_informational(change(previous))
    assert c("previous-date").input_value() == previous
    increase_layout()

    # Source details remain available inside the answer, without opening by default.
    expect(c("sources-detail")).to_be_visible()
    assert c("sources-detail").get_attribute("open") is None
    assert c("sources-detail").evaluate("el => !!el.closest('#claim-answer')")
    expect(c("source-table")).to_be_hidden()
    open_detail("sources-detail")
    expect(c("source-table")).to_be_visible()
    expect(c("source-table")).to_contain_text(date.fromisoformat(previous).strftime("%d.%m.%Y"))
    c("sources-detail").locator(":scope > summary").click()

    # Annual wage publications retain their own source periods. For the shipped
    # 2026 review, the latest CN observation is 2025, not a change during 2026.
    expect(c("labor-period")).to_contain_text(latest_labor["period"])
    open_detail("labor-detail")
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
    c("labor-detail").locator(":scope > summary").click()
    c("show-result").click()
    assert c("answer").evaluate("el => el === document.activeElement"), "result action lost keyboard focus"
    assert c("answer").evaluate("el => { const r=el.getBoundingClientRect(); return r.top>=0 && r.top<innerHeight; }"), "result is outside the viewport"
    assert c("previous-percent").input_value() == "" and c("requested-percent").input_value() == "5"
    layout()

    # Product details are optional. A valid weight applies immediately, with no
    # prior-percentage requirement or extra baseline confirmation.
    open_detail("cost-detail")
    c("weight").fill("60")
    incremental = D(".6") * change(previous)
    number(c("market"), incremental, "primary estimate uses the entered product cost weight")
    expect(c("market-label")).to_have_text("אומדן השינוי בעלות")
    number(c("requested"), D(".05"), "weighted estimate does not change the supplier request")
    expect(c("scope")).to_contain_text("אומדן חלקי")
    expect(c("scope")).to_contain_text("כוח אדם ויתר העלויות נחשבו קבועים")
    if incremental <= 0:
        expect(c("outcome")).to_contain_text("לא תומך")
        expect(c("outcome")).to_contain_text("5.00%")
    elif abs(incremental - D(".05")) < D("1e-12"):
        expect(c("outcome")).to_contain_text("הבקשה תואמת")
    elif incremental < D(".05"):
        expect(c("outcome")).to_contain_text("הבקשה גבוהה מהאומדן")
        number(c("outcome"), D(".05") - incremental, "the verdict states the independent percentage-point gap")
    else:
        expect(c("outcome")).to_contain_text("הבקשה אינה גבוהה")
    c("current-price").fill("206")
    price_step()
    history_is_informational(incremental, with_price=True)
    weighted_result = result_snapshot()
    c("current-price").fill("")
    expect(c("price-path"), label + ": clearing a real price restored a synthetic price path").to_be_hidden()
    number(c("market"), incremental, "clearing the optional price preserves the market estimate")
    number(c("requested"), D(".05"), "clearing the optional price preserves the new request")
    c("current-price").fill("206")
    price_step()
    assert result_snapshot() == weighted_result, "restoring the current price changed the supplier verdict"

    # A missing request cannot produce a verdict. An explicit zero remains zero.
    c("requested-percent").fill("")
    expect(c("requested")).to_have_text("—")
    expect(c("answer")).to_have_attribute("data-state", "waiting")
    expect(c("outcome")).to_contain_text("הזן")
    c("requested-percent").fill("0")
    number(c("requested"), D(0), "an explicit zero request is not missing")
    number(c("market"), incremental, "a zero request does not change the estimate")
    assert "הזן" not in normalized(c("outcome")), "an explicit zero was treated as a missing request"
    price_step(request=D(0))
    c("requested-percent").fill("5")
    assert result_snapshot() == weighted_result, "restoring the new request changed the result"
    layout()
    if label.startswith("Chrome "):
        directory = Path("/tmp/claim-screenshots")
        directory.mkdir(parents=True, exist_ok=True)
        suffix = label.removeprefix("Chrome ")
        page.screenshot(path=str(directory / f"claim-chrome-{suffix}.png"), full_page=True)
        c("answer").screenshot(path=str(directory / f"claim-result-chrome-{suffix}.png"))

    # The date changes the market window; the historical percentage never does.
    c("previous-date").fill(earlier)
    number(c("market"), D(".6") * change(earlier), "the selected previous date is the actual comparison anchor")
    expect(c("result-note")).to_contain_text(date.fromisoformat(earlier).strftime("%d.%m.%Y"))
    price_step()
    c("previous-date").fill(previous)
    number(c("market"), incremental, "restoring the comparison anchor")

    # Price arithmetic stays available when a market comparison cannot be made.
    c("previous-date").fill((date.fromisoformat(end) + timedelta(days=1)).isoformat())
    expect(c("market-error")).to_be_visible()
    expect(c("market")).to_have_text("—")
    expect(c("answer")).to_have_attribute("data-state", "waiting")
    expect(c("outcome")).to_contain_text("חסרים נתונים")
    expect(c("result-note")).to_contain_text("אין מסקנה")
    number(c("requested"), D(".05"), "missing market coverage does not change the new request")
    price_step()
    c("previous-date").fill(previous)
    number(c("market"), incremental, "restored valid period")
    c("weight").fill("101")
    expect(c("answer")).to_have_attribute("data-state", "waiting")
    expect(c("market-label")).not_to_have_text("אומדן השינוי בעלות")
    expect(c("outcome")).to_contain_text("צריך לתקן")
    c("weight").fill("60")
    number(c("market"), incremental, "valid weight restored")
    price_step()
    layout()

    # Browser-local state preserves the date, optional blank history and weights.
    locked = False
    page.reload(wait_until="networkidle")
    c("previous-date").wait_for()
    assert c("previous-date").input_value() == previous
    assert c("previous-percent").input_value() == ""
    assert c("requested-percent").input_value() == "5"
    assert c("weight").input_value() == "60"
    assert c("current-price").input_value() == "206"
    number(c("market"), incremental, "preserved browser-local scenario")
    price_step()
    assert c("cost-detail").get_attribute("open") is None
    assert c("labor-detail").get_attribute("open") is None

    # An older original-basis weight belongs to another date. Migration clears
    # that weight, preserves the user's inputs and adopts only previousDate.
    page.evaluate("""earlier => {
        const saved = JSON.parse(localStorage.getItem('gz_claim'));
        localStorage.setItem('gz_claim', JSON.stringify({
            ...saved, previousPercent: '17', basis: 'original',
            originalDate: earlier, settled: true, weight: '60'
        }));
    }""", earlier)
    page.reload(wait_until="networkidle")
    c("previous-date").wait_for()
    expect(c("previous-date")).to_have_value(previous)
    expect(c("previous-percent")).to_have_value("17")
    expect(c("requested-percent")).to_have_value("5")
    expect(c("current-price")).to_have_value("206")
    expect(c("weight"), label + ": an older-basis weight was silently reused").to_have_value("")
    number(c("market"), change(previous), "legacy settings cannot change the current comparison anchor")
    price_step()
    migrated = page.evaluate("JSON.parse(localStorage.getItem('gz_claim'))")
    assert not {"basis", "originalDate", "settled"}.intersection(migrated), "retired basis settings survived migration"
    locked = True
    c("details-link").click()
    page.wait_for_url(base + "#supplier-details")
    expect(loc("#qc-from"), label + ": a legacy original date leaked into detailed analysis").to_have_value(previous)
    expect(loc("#qc-to")).to_have_value(end)
    loc('#tabs [data-view="supplier"]').click()
    open_detail("cost-detail")
    c("weight").fill("60")
    number(c("market"), incremental, "a newly entered weight uses the previous update date")

    # Changing the material preserves the entered dates and requests.
    choose("dce_pp", "PP0")
    assert c("previous-date").input_value() == previous
    assert c("previous-percent").input_value() == "17"
    assert c("requested-percent").input_value() == "5"
    assert not c("weight").input_value()
    number(c("requested"), D(".05"), "a different material preserves the new request")
    price_step()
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
    open_detail("labor-detail")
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
            ...previous, id: 'lme_cu_3m', weight: '60'
        }));
    }""")
    locked = False
    page.goto(base + "#supplier", wait_until="networkidle")
    page.reload(wait_until="networkidle")
    c("previous-date").wait_for()
    assert c("previous-date").input_value() == previous
    assert c("previous-percent").input_value() == "17"
    assert c("requested-percent").input_value() == "5"
    assert not c("weight").input_value()
    assert page.evaluate("JSON.parse(localStorage.getItem('gz_claim')).id") == "lme_cu_close"
    selected_claim = loc("#claim-instrument .instrument-selected")
    expect(selected_claim, label + ": a saved unavailable source is still presented as a selectable quote").to_be_hidden()
    expect(selected_claim.locator(".instrument-price")).to_have_count(0)
    expect(c("instrument-search-hint")).to_be_visible()
    expect(c("instrument-search-hint")).to_have_text("בחר חומר גלם זמין מתוך החיפוש.")
    number(c("requested"), D(".05"), "source migration preserves the new request")
    price_step()
    expect(c("market-error")).to_be_visible()
    expect(c("market")).to_have_text("—")
    expect(c("answer")).to_have_attribute("data-state", "waiting")
    saved_unavailable = page.evaluate("localStorage.getItem('gz_claim')")
    for query in ("", *mcu_aliases):
        c("instrument-search").fill(query)
        picker_results("claim-instrument", public_materials if not query else set())
        expect(c("instrument-search-results").locator('[aria-pressed="true"]')).to_have_count(0)
        c("instrument-search").press("Enter")
        expect(selected_claim).to_be_hidden()
        expect(c("previous-date")).to_have_value(previous)
        expect(c("previous-percent")).to_have_value("17")
        expect(c("requested-percent")).to_have_value("5")
        expect(c("market")).to_have_text("—")
        expect(c("answer")).to_have_attribute("data-state", "waiting")
        assert page.evaluate("localStorage.getItem('gz_claim')") == saved_unavailable, "searching replaced a saved unavailable source or changed the supplier history"
    c("instrument-search").press("Escape")
    price_step()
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
    print("PASS supplier request", label, "since-date comparison, optional history invariance, current prices, missing data, local privacy and migration")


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
