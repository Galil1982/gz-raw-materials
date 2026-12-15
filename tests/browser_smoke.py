"""Local Chrome smoke test. Only use an ephemeral test key and an external fixture."""
import json
import os
import re
import shutil
import tempfile
import threading
from collections import defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT = Path(os.environ.get("GZ_TEST_ROOT", Path(__file__).resolve().parents[1]))
PRIVATE = "lme_cu_close lme_cu_3m lme_cu_cash lme_zn_cash lme_zn_3m brass_idx".split()
VISIBLE_PRIVATE = [name for name in PRIVATE if name != "lme_cu_3m"]
PUBLIC = "cny_usd twd_usd dce_pp jtgroup comex_hg".split()
PUBLIC_MATERIALS = {"comex_hg", "comex_hg_t", "dce_pp"}
MCU_ALIASES = ("MCU", "MCU3", "COOPER", "COOPER MCU", "Copper MCU3", "LME Copper 3 Month")

class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

def source_months(fixture, series_id):
    """Independent Decimal means and eligibility from the raw source dates."""
    meta = json.loads((ROOT / "data/latest.json").read_text(encoding="utf8"))
    as_of, current = meta["updated_at"][:10], meta["updated_at"][:7]
    peers = ("lme_cu_3m", "lme_cu_cash", "lme_zn_3m", "lme_zn_cash")
    sources = {}
    for name in dict.fromkeys((series_id, *peers)):
        path = fixture if name == "lme_cu_close" else fixture.with_name(name + ".json")
        source = json.loads(path.read_text(encoding="utf8"), parse_float=Decimal, parse_int=Decimal)
        assert source["id"] == name
        sources[name] = [row for row in source["rows"] if row["date"] <= as_of]
    groups, dates = defaultdict(list), defaultdict(set)
    for sample in sources[series_id]:
        month = sample["date"][:7]
        groups[month].append(sample["value"])
        dates[month].add(sample["date"])
    means = {month: sum(values) / len(values) for month, values in groups.items()}
    calendars = {}
    for name in peers:
        calendars[name] = defaultdict(set)
        for row in sources[name]:
            calendars[name][row["date"][:7]].add(row["date"])
    coverage, eligible = {}, []
    for month in sorted(means):
        expected = set().union(*(calendars[name][month] for name in peers))
        missing = sorted(expected - dates[month])
        unmatched = sorted(dates[month] - calendars["lme_cu_3m"][month]) if series_id == "lme_cu_close" else []
        coverage[month] = {"missing": missing, "unmatched": unmatched}
        # A closed month needs a later observation and complete peer-date coverage.
        # Only this series' values enter its mean; the peer values are never used.
        if month < min(current, max(means)) and len(groups[month]) >= 2 and not missing and not unmatched:
            eligible.append(month)
    assert len(eligible) >= 2, f"Not enough complete months for {series_id}: {coverage}"
    return dict(current=current, prior=eligible[-2], latest=eligible[-1], means=means,
                eligible=eligible, coverage=coverage)


def price_text(value):
    return f"{value.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):,.2f}"


def percent_text(ratio):
    return ("+" if ratio > 0 else "") + price_text(ratio * 100) + "%"


def picker_results(page, container, expected_ids):
    results = page.locator("#" + container + "-search-results")
    rows = results.locator("[data-instrument]")
    expect(results).to_be_visible()
    expect(rows, "picker count includes locked or unrelated quotes").to_have_count(len(expected_ids))
    actual = rows.evaluate_all("rows => rows.map(row => row.dataset.instrument)")
    assert set(actual) == set(expected_ids), (container, actual, sorted(expected_ids))
    expect(results.locator("[data-instrument]:disabled")).to_have_count(0)
    status = page.locator("#" + container + "-search-status")
    expect(status).to_be_visible()
    if not expected_ids:
        expect(status).to_contain_text("לא נמצא")
    else:
        expect(status).to_have_text("נמצא מדד אחד." if len(expected_ids) == 1 else f"{len(expected_ids)} מדדים נמצאו.")


def check_supplier_months(page, months, closing_months):
    current, prior, latest, means = (months[name] for name in ("current", "prior", "latest", "means"))
    loc = page.locator
    loc('#sp-modes button[data-mode="monthly"]').click()
    start, end = loc("#sp-month-from"), loc("#sp-month-to")
    for choice in (start, end):
        choice.wait_for()
        assert not choice.locator(f'option[value="{current}"]:enabled').count()
    end.select_option(latest)
    start.select_option(prior)
    loc("#sp-rows select").first.select_option("lme_cu_3m")
    weights = loc('#sp-rows input[data-k="w"]')
    weights.nth(1).fill("0")
    weights.first.fill("100")
    assert start.input_value() == prior and end.input_value() == latest
    pct = (means[latest] / means[prior] - 1) * 100
    expected = ("+" if pct > 0 else "") + price_text(pct) + "%"
    result = loc("#sp-result .nums .nb .v").first
    result.wait_for()
    assert result.inner_text().strip() == expected
    # Prevent comparisons of a single month against itself.
    start.select_option(latest)
    assert not result.count() and "לא ניתן לחשב" in loc("#sp-result").inner_text()
    start.select_option(prior)
    assert result.inner_text().strip() == expected
    # Reject a known incomplete closing month, even though daily observations exist.
    close_latest, close_means = closing_months["latest"], closing_months["means"]
    close_first = closing_months["eligible"][0]
    assert close_first.startswith("2019-")
    assert closing_months["coverage"]["2019-01"]["missing"]
    assert "2019-01" not in closing_months["eligible"]
    loc("#sp-rows select").first.select_option("lme_cu_close")
    end.select_option(close_latest)
    start.select_option("2019-01")
    assert not result.count() and "לא ניתן לחשב" in loc("#sp-result").inner_text()
    assert "חסרים ימי מסחר" in loc("#sp-result").inner_text()
    assert price_text(close_means["2019-01"]) not in loc("#sp-result").inner_text()
    # Use an independently eligible historical month for the Decimal comparison.
    start.select_option(close_first)
    close_expected = percent_text(close_means[close_latest] / close_means[close_first] - 1)
    result.wait_for()
    assert result.inner_text().strip() == close_expected
    assert price_text(close_means[close_first]) in loc("#sp-result").inner_text()
    loc("#sp-rows select").first.select_option("lme_cu_3m")
    end.select_option(latest)
    start.select_option(prior)
    assert result.inner_text().strip() == expected
    print(f"PASS supplier {prior} vs {latest}, January 2019 rejection, independent closing means {close_first} to {close_latest}")


def check(browser, base, width, height, key, closing_rows, months, closing_months):
    row = closing_rows[-1]
    issues = []
    context = browser.new_context(viewport={"width": width, "height": height}, service_workers="block")
    context.set_default_timeout(8000)
    def restrict(route):
        if route.request.url.startswith(base) and key not in route.request.url:
            return route.continue_()
        issues.append("external or unsafe request")
        route.abort()
    context.route("**/*", restrict)
    for unlocked in (False, True):
        page = context.new_page()
        page.on("pageerror", lambda _: issues.append("page error"))
        loc = page.locator
        tile = lambda name: loc(f'#home-tiles .tile[data-id="{name}"]')
        page.goto(base + ("#view=" + key if unlocked else ""), wait_until="networkidle")
        for name in PUBLIC + (VISIBLE_PRIVATE if unlocked else []):
            tile(name).locator(".v").wait_for()
            stamp = tile(name).locator(".quote-checked")
            assert "נבדק:" in stamp.inner_text() and "שעון ישראל" in stamp.inner_text(), name
            assert stamp.evaluate("el => parseFloat(getComputedStyle(el).fontSize)") >= 14, name
        assert not loc('[data-id*="2424"]').count() and not issues
        for fx in ["cny_usd","twd_usd"]:
            assert "Yahoo" in tile(fx).inner_text() or "FRED" in tile(fx).inner_text()
            assert "יומי" not in tile(fx).inner_text() or "היסטוריה" not in tile(fx).inner_text()
        assert page.evaluate("location.hash.indexOf('view=') < 0")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        home_search = loc("#home-instruments-search")
        home_search.fill("")
        picker_results(page, "home-instruments", set(PUBLIC) | {"comex_hg_t"} | (set(VISIBLE_PRIVATE) if unlocked else set()))
        if not unlocked:
            assert all(not tile(name).count() for name in PRIVATE)
            selected = loc("#home-instruments .instrument-selected")
            expect(selected).to_be_visible()
            initial_selection = selected.text_content()
            initial_home = page.evaluate("localStorage.getItem('gz_homeInstrument')")
            home_search.press("Enter")
            expect(selected).to_have_text(initial_selection)
            assert page.evaluate("localStorage.getItem('gz_homeInstrument')") == initial_home
            for query in MCU_ALIASES:
                home_search.fill(query)
                picker_results(page, "home-instruments", set())
                home_search.press("Enter")
                expect(selected).to_have_text(initial_selection)
                assert page.evaluate("localStorage.getItem('gz_homeInstrument')") == initial_home
            loc('#tabs [data-view="supplier"]').click()
            loc("#claim-instrument-search").fill("")
            picker_results(page, "claim-instrument", PUBLIC_MATERIALS)
            for query in (*MCU_ALIASES, "601609", "CNY", "TWD"):
                loc("#claim-instrument-search").fill(query)
                picker_results(page, "claim-instrument", set())
            assert not issues
            page.close()
            continue
        close = tile("lme_cu_close")
        expected = f"{row['value']:,.2f}"
        day = date.fromisoformat(row["date"]).strftime("%d.%m.%Y")
        assert expected in close.locator(".v").inner_text() and day in close.inner_text()
        assert not tile("lme_cu_3m").count()
        assert "MCU" in close.inner_text() and "מחיר אחרון" in close.inner_text()
        assert "ללא פרמיה" in tile("brass_idx").inner_text()
        assert loc("#market-note").is_hidden()

        # The simple search exposes one latest MCU choice with the real source quote.
        # Prices come from this run's existing disposable fixture.
        for query in MCU_ALIASES:
            home_search.fill(query)
            picker_results(page, "home-instruments", {"lme_cu_close"})
            found_close = loc('#home-instruments [data-instrument="lme_cu_close"]')
            expect(found_close).to_be_enabled()
            assert not loc('#home-instruments [data-instrument="lme_cu_3m"]').count()
            assert "נחושת · Copper (MCU)" in found_close.inner_text()
            assert "מחיר אחרון" in found_close.inner_text()
            assert "סגירה" not in found_close.inner_text() and "ייחוס" not in found_close.inner_text()
            assert found_close.locator(".instrument-value strong").inner_text() == expected + " $ לטון"
            assert day in found_close.locator(".instrument-value small").inner_text()
        home_search.press("Escape")

        # The first calendar day is outside the genuine history; do not move it.
        loc('#tabs [data-view="supplier"]').click()
        loc("#claim-instrument-search").fill("")
        picker_results(page, "claim-instrument", PUBLIC_MATERIALS | set(VISIBLE_PRIVATE))
        for query in ("601609", "CNY", "TWD"):
            loc("#claim-instrument-search").fill(query)
            picker_results(page, "claim-instrument", set())
        loc("#claim-instrument-search").fill("MCU")
        picker_results(page, "claim-instrument", {"lme_cu_close"})
        expect(loc('#claim-instrument [data-instrument="lme_cu_close"]')).to_be_enabled()
        loc('#claim-instrument [data-instrument="lme_cu_close"]').click()
        loc("#claim-country").select_option("cn")
        loc("#claim-currency").select_option("USD")
        loc("#claim-previous-date").fill("2019-01-01")
        loc("#claim-previous-percent").fill("3")
        loc("#claim-requested-percent").fill("5")
        loc("#claim-cost-detail > summary").click()
        loc("#claim-weight").fill("60")
        assert loc("#claim-previous-date").input_value() == "2019-01-01"
        assert "מחיר אחרון" in loc("#claim-instrument .instrument-selected").inner_text()
        expect(loc("#claim-requested")).to_have_text("+5.00%")
        assert loc("#claim-market").inner_text().strip() == "—"
        assert loc("#claim-market-error").is_visible()
        assert "נתונים רק" in loc("#claim-market-error").inner_text()
        expect(loc("#claim-answer")).to_have_attribute("data-state", "waiting")
        assert "אין מסקנה" in loc("#claim-result-note").inner_text()
        assert not issues
        # A real historical baseline is checked against the same source in Decimal.
        # The date is derived from this disposable fixture, not from a user's case.
        historical = closing_rows[-120]
        loc("#claim-weight").fill("")
        loc("#claim-previous-date").fill(historical["date"])
        market_change = row["value"] / historical["value"] - 1
        expect(loc("#claim-market")).to_have_text(percent_text(market_change))
        loc("#claim-weight").fill("60")
        weighted_change = Decimal(".6") * market_change
        assert loc("#claim-previous-date").input_value() == historical["date"]
        expect(loc("#claim-market")).to_have_text(percent_text(weighted_change))
        expect(loc("#claim-market-label")).to_have_text("אומדן השינוי בעלות")
        assert loc("#claim-market-error").is_hidden()
        verdict = loc("#claim-outcome").inner_text()
        for history in ("17", ""):
            loc("#claim-previous-percent").fill(history)
            expect(loc("#claim-market")).to_have_text(percent_text(weighted_change))
            expect(loc("#claim-requested")).to_have_text("+5.00%")
            expect(loc("#claim-outcome"), "historical percentage changed the private-source verdict").to_have_text(verdict)
            expect(loc("#claim-previous-date")).to_have_value(historical["date"])
        assert not issues
        print("PASS private MCU: single latest source, missing first-day boundary, historical and weighted Decimal comparisons")
        loc('#tabs [data-view="home"]').click()
        close.click()
        page.wait_for_url(base + "#prices")
        loc("#pr-sub").wait_for()
        assert day in loc("#pr-sub").inner_text() and "מחיר אחרון" in loc("#pr-sub").inner_text()
        current, latest, means = (months[name] for name in ("current", "latest", "means"))
        assert loc("#pr-more").get_attribute("open") is None
        loc("#pr-more > summary").click()
        loc('#pr-modes button[data-mode="monthly"]').click()
        loc("#pr-monthly").wait_for()
        assert "ייחוס" in loc("#pr-title").inner_text()
        assert price_text(means[latest]) in loc("#pr-kpis").inner_text()
        loc("#pr-month-from").select_option(latest)
        assert loc("#pr-chart").is_hidden() and price_text(means[latest]) in loc("#pr-kpis").inner_text()
        loc("#pr-month-ranges [data-n='0']").click()
        assert "2019" in loc("#pr-kpis").inner_text()
        loc("#pr-month-source").select_option("lme_cu_close")
        assert "MCU" in loc("#pr-title").inner_text()
        close_first = closing_months["eligible"][0]
        assert close_first.startswith("2019-")
        assert closing_months["coverage"]["2019-01"]["missing"]
        assert "2019-01" not in closing_months["eligible"]
        january_row = loc("#pr-month-table tbody tr").filter(has_text="ינואר 2019")
        history_detail = loc("#pr-history")
        try:
            # The monthly table is in its own closed details element, separate
            # from the chart controls. Open it before reading rendered row text.
            expect(history_detail).to_be_visible()
            if history_detail.get_attribute("open") is None:
                loc("#pr-history > summary").click()
            expect(january_row).to_be_visible()
            expect(january_row.locator('td[colspan="4"]')).to_contain_text("חסרים ימי מסחר")
            assert price_text(closing_months["means"]["2019-01"]) not in loc("#pr-kpis").inner_text()
            assert price_text(closing_months["means"][close_first]) in loc("#pr-kpis").inner_text()
        except Exception:
            # Deliberately omit URLs, storage, keys and numeric price values.
            # Keep the UI state and calendar reason visible in CI failure logs.
            details = page.evaluate("""() => {
                const history = document.querySelector('#pr-history');
                const row = [...document.querySelectorAll('#pr-month-table tbody tr')]
                    .find(item => item.textContent.includes('ינואר 2019'));
                const month = monthly.buckets('lme_cu_close').get('2019-01');
                const redact = text => String(text || '').replace(/[0-9][0-9,.:-]*/g, '[number]');
                return {
                    source: document.querySelector('#pr-month-source')?.value,
                    from: document.querySelector('#pr-month-from')?.value,
                    to: document.querySelector('#pr-month-to')?.value,
                    history: {open: history?.open, hidden: history?.hidden},
                    row: row ? {text: redact(row.innerText), content: redact(row.textContent),
                        hidden: row.hidden, height: row.getBoundingClientRect().height,
                        cells: row.cells.length, reasonColspan: row.querySelector('td[colspan]')?.getAttribute('colspan')} : null,
                    month: month ? {ok: month.ok, reason: month.reason, count: month.count,
                        first: month.first, last: month.last} : null
                };
            }""")
            details["fixture_missing_dates"] = closing_months["coverage"]["2019-01"]["missing"]
            details["first_eligible_month"] = close_first
            print("MONTHLY_DIAGNOSTIC " + json.dumps(details, ensure_ascii=False), flush=True)
            raise
        loc("#pr-history > summary").click()
        # A long graph may contain source gaps. Do not assume every month is complete.
        loc("#pr-month-source").select_option("lme_cu_3m")
        assert price_text(means[latest]) in loc("#pr-kpis").inner_text()
        if current in means:
            loc("#pr-partial").wait_for()
            assert price_text(means[current]) in loc("#pr-partial").inner_text()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        loc('#pr-modes button[data-mode="close"]').click()
        assert loc("#pr-monthly").is_hidden()
        assert day in loc("#pr-sub").inner_text() and "מחיר אחרון" in loc("#pr-sub").inner_text()
        codes = loc("#pr-ranges button[data-r]").evaluate_all("buttons => buttons.map(b => b.dataset.r)")
        assert set("1W 1M 3M 1Y 3Y 5Y ALL CUSTOM".split()) <= set(codes)
        for code in codes:
            button = loc(f'#pr-ranges button[data-r="{code}"]')
            button.click()
            assert button.get_attribute("aria-pressed") == "true" and not issues
        loc("#pr-from").fill("2019-01-01")
        loc("#pr-to").fill("2019-01-31")
        january = [observation for observation in closing_rows if observation["date"][:7] == "2019-01"]
        assert len(january) > 1
        jan_close = loc('#pr-tiles .tile[data-id="lme_cu_close"]')
        assert date.fromisoformat(january[-1]["date"]).strftime("%d.%m.%Y") in jan_close.inner_text()
        assert price_text(january[-1]["value"]) in jan_close.locator(".v").inner_text()
        assert not loc('#pr-tiles .tile[data-id="lme_cu_3m"]').count()
        jan_close.click()
        loc('#pr-ranges button[data-r="ALL"]').click()
        loc("#pr-chart canvas").first.wait_for()
        assert "2019" in loc("#pr-kpis").inner_text()
        for view, selector in [("compare", "#cmp-table tbody tr"), ("supplier", "#sp-rows select"), ("home", "#home-tiles")]:
            loc(f'#tabs [data-view="{view}"]').click()
            if view=="compare":
                sources=loc("#cmp-sources-detail")
                if sources.get_attribute("open") is None:
                    sources.locator("summary").click()
                expect(loc("#cmp-table")).to_be_visible()
            if view=="supplier":
                page.goto(base+"#supplier-details", wait_until="networkidle")
                loc("#qc-local").wait_for()
                assert loc("#qc-basis").input_value()=="lme_cu_close"
                assert loc("#qc-country").input_value()=="cn"
                assert loc("#qc-pair").input_value()=="USD"
                for source in ["lme_cu_close","lme_cu_cash","comex_hg_t","lme_cu_3m"]:
                    loc("#qc-basis").select_option(source)
                    assert loc("#qc-basis").input_value()==source and loc("#qc-local").is_visible()
                for material in ["zinc","brass","copper"]:
                    loc("#qc-material").select_option(material)
                    assert loc("#qc-local").is_visible()
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                loc("#qc-advanced").click()
            loc(selector).first.wait_for()
            if view == "compare":
                loc('#cmp-modes [data-mode="monthly"]').click()
                loc("#cmp-table tbody tr").first.wait_for()
                loc("#cmp-chart canvas").first.wait_for()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                assert page.evaluate("""echarts.getInstanceByDom(document.querySelector('#cmp-chart'))
                    .getOption().series.every(s=>s.data[0]===100)""")
            elif view == "supplier":
                check_supplier_months(page, months, closing_months)
            assert not issues
        loc("#refresh").click()
        loc("#refresh:enabled").wait_for()
        assert expected in close.locator(".v").inner_text()
        page.reload(wait_until="networkidle")
        assert expected in close.locator(".v").inner_text() and not issues
    context.close()
    print(f"PASS Chrome {width}x{height} public, private, periods, monthly averages, comparison, supplier, refresh")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Assertions must be enabled")
    try:
        key = os.environ.pop("GZ_TEST_KEY")
        assert re.fullmatch(r"[A-Za-z0-9_-]{43}", key)
        fixture = Path(os.environ["GZ_TEST_FIXTURE"])
        closing_rows = json.loads(fixture.read_text(encoding="utf8"), parse_float=Decimal, parse_int=Decimal)["rows"]
        assert closing_rows[0]["date"] == "2019-01-02" and len(closing_rows) > 120
        months = source_months(fixture, "lme_cu_3m")
        closing_months = source_months(fixture, "lme_cu_close")
        with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
            for name in ("index.html", "manifest.webmanifest", "sw.js"):
                shutil.copy(ROOT / name, folder)
            for name in ("app", "data"):
                shutil.copytree(ROOT / name, Path(folder) / name)
            with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=folder)) as server:
                threading.Thread(target=server.serve_forever, daemon=True).start()
                browser = pw.chromium.launch(channel="chrome", headless=True)
                for width, height in ((390, 844), (1440, 960)):
                    check(browser, f"http://127.0.0.1:{server.server_port}/", width, height, key, closing_rows, months, closing_months)
                browser.close()
                server.shutdown()
    except Exception as exc:
        tb = exc.__traceback__
        while tb.tb_next and tb.tb_next.tb_frame.f_code.co_filename == __file__:
            tb = tb.tb_next
        raise SystemExit(f"Browser smoke failed, {type(exc).__name__}, line {tb.tb_lineno}") from None

