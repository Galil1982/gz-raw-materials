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
from playwright.sync_api import sync_playwright

ROOT = Path(os.environ.get("GZ_TEST_ROOT", Path(__file__).resolve().parents[1]))
PRIVATE = "lme_cu_close lme_cu_3m lme_cu_cash lme_zn_cash lme_zn_3m brass_idx".split()
PUBLIC = "cny_usd twd_usd dce_pp jtgroup comex_hg".split()

class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

def reference_months(fixture):
    """Independent oracle from daily reference prices, never the closing quote."""
    meta = json.loads((ROOT / "data/latest.json").read_text(encoding="utf8"))
    current = meta["updated_at"][:7]
    ref = json.loads(fixture.with_name("lme_cu_3m.json").read_text(encoding="utf8"),
                     parse_float=Decimal, parse_int=Decimal)
    assert ref["id"] == "lme_cu_3m"
    groups = defaultdict(list)
    for sample in ref["rows"]:
        groups[sample["date"][:7]].append(sample["value"])
    means = {month: sum(values) / len(values) for month, values in groups.items()}
    prior, latest = sorted(month for month in means if month < min(current,max(means)))[-2:]
    return current, prior, latest, means


def price_text(value):
    return f"{value.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):,.2f}"


def check_supplier_months(page, months):
    current, prior, latest, means = months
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
    # A missing closing month must never be filled with reference prices.
    loc("#sp-rows select").first.select_option("lme_cu_close")
    start.select_option("2019-01")
    assert not result.count() and "אין מסקנה" in loc("#sp-result").inner_text()
    loc("#sp-rows select").first.select_option("lme_cu_3m")
    start.select_option(prior)
    assert result.inner_text().strip() == expected
    print(f"PASS supplier {prior} vs {latest}, Decimal reference, no conclusion without coverage")


def check(browser, base, width, height, key, row, months):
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
        for name in PUBLIC + (PRIVATE if unlocked else []):
            tile(name).locator(".v").wait_for()
        assert not loc('[data-id*="2424"]').count() and not issues
        for fx in ["cny_usd","twd_usd"]:
            assert "Yahoo" in tile(fx).inner_text() or "FRED" in tile(fx).inner_text()
            assert "יומי" not in tile(fx).inner_text() or "היסטוריה" not in tile(fx).inner_text()
        assert page.evaluate("location.hash.indexOf('view=') < 0")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if not unlocked:
            assert all(not tile(name).count() for name in PRIVATE)
            page.close()
            continue
        close = tile("lme_cu_close")
        expected = f"{row['value']:,.2f}"
        day = date.fromisoformat(row["date"]).strftime("%d.%m.%Y")
        assert expected in close.locator(".v").inner_text() and day in close.inner_text()
        assert "ייחוס" in tile("lme_cu_3m").inner_text()
        assert "ללא פרמיה" in tile("brass_idx").inner_text()
        assert loc("#market-note").is_hidden()

        # The user's familiar alias must expose both distinct LME price types.
        # Prices come from this run's existing disposable fixture.
        home_search = loc("#home-instruments-search")
        home_search.fill("MCU")
        found_close = loc('#home-instruments [data-instrument="lme_cu_close"]')
        found_reference = loc('#home-instruments [data-instrument="lme_cu_3m"]')
        assert found_close.is_visible() and found_close.is_enabled()
        assert found_reference.is_visible() and found_reference.is_enabled()
        assert "סגירת יום" in found_close.inner_text()
        assert "ייחוס" in found_reference.inner_text()
        assert found_close.locator(".instrument-value strong").inner_text() == expected + " $ לטון"
        assert day in found_close.locator(".instrument-value small").inner_text()
        home_search.press("Escape")

        # Synthetic price increases remain calculable even when the selected
        # closing series cannot cover the requested historical baseline.
        loc('#tabs [data-view="supplier"]').click()
        loc("#claim-instrument-search").fill("MCU")
        loc('#claim-instrument [data-instrument="lme_cu_close"]').click()
        loc("#claim-previous-date").fill("2019-02-14")
        loc("#claim-previous-percent").fill("3")
        loc("#claim-requested-percent").fill("5")
        loc("#claim-cost-detail > summary").click()
        loc("#claim-weight").fill("60")
        loc("#claim-settled").check()
        assert loc("#claim-previous-date").input_value() == "2019-02-14"
        assert "סגירת יום" in loc("#claim-instrument .instrument-selected").inner_text()
        assert loc("#claim-total").inner_text().strip() == "+8.15%"
        assert loc("#claim-market").inner_text().strip() == "—"
        assert loc("#claim-market-error").is_visible()
        assert "נתונים רק" in loc("#claim-market-error").inner_text()
        assert loc("#claim-weighted-result").is_hidden()
        assert not loc("#claim-expected").inner_text().strip()
        assert not loc("#claim-gap").inner_text().strip()
        assert "אין מסקנה" in loc("#claim-result-note").inner_text()
        assert not issues
        print("PASS private MCU search and insufficient closing history preserve the baseline and cumulative increase")
        loc('#tabs [data-view="home"]').click()
        close.click()
        page.wait_for_url(base + "#prices")
        loc("#pr-sub").wait_for()
        assert day in loc("#pr-sub").inner_text() and "סגירה" in loc("#pr-sub").inner_text()
        current, _, latest, means = months
        loc('#pr-modes button[data-mode="monthly"]').click()
        loc("#pr-monthly").wait_for()
        assert "ייחוס" in loc("#pr-title").inner_text()
        assert price_text(means[latest]) in loc("#pr-kpis").inner_text()
        loc("#pr-month-from").select_option(latest)
        assert loc("#pr-chart").is_hidden() and price_text(means[latest]) in loc("#pr-kpis").inner_text()
        loc("#pr-month-ranges [data-n='0']").click()
        assert "2019" in loc("#pr-kpis").inner_text()
        loc("#pr-month-source").select_option("lme_cu_close")
        assert "סגירה" in loc("#pr-title").inner_text() and "%" not in loc("#pr-pill").inner_text()
        loc("#pr-month-source").select_option("lme_cu_3m")
        assert price_text(means[latest]) in loc("#pr-kpis").inner_text()
        if current in means:
            loc("#pr-partial").wait_for()
            assert price_text(means[current]) in loc("#pr-partial").inner_text()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        loc('#pr-modes button[data-mode="close"]').click()
        assert loc("#pr-monthly").is_hidden()
        assert day in loc("#pr-sub").inner_text() and "סגירה" in loc("#pr-sub").inner_text()
        codes = loc("#pr-ranges button[data-r]").evaluate_all("buttons => buttons.map(b => b.dataset.r)")
        assert set("1W 1M 3M 1Y 3Y 5Y ALL CUSTOM".split()) <= set(codes)
        for code in codes:
            button = loc(f'#pr-ranges button[data-r="{code}"]')
            button.click()
            assert button.get_attribute("aria-pressed") == "true" and not issues
        loc("#pr-from").fill("2019-01-01")
        loc("#pr-to").fill("2019-01-31")
        assert "31.01.2019" in loc('#pr-tiles .tile[data-id="lme_cu_3m"]').inner_text()
        assert "אין נתון" in loc('#pr-tiles .tile[data-id="lme_cu_close"]').inner_text()
        loc('#pr-tiles .tile[data-id="lme_cu_3m"]').click()
        loc('#pr-ranges button[data-r="ALL"]').click()
        loc("#pr-chart canvas").first.wait_for()
        assert "2019" in loc("#pr-kpis").inner_text()
        for view, selector in [("compare", "#cmp-table tbody tr"), ("supplier", "#sp-rows select"), ("home", "#home-tiles")]:
            loc(f'#tabs [data-view="{view}"]').click()
            if view=="supplier":
                page.goto(base+"#supplier-details", wait_until="networkidle")
                loc("#qc-local").wait_for()
                assert loc("#qc-basis").input_value()=="lme_cu_3m"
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
                check_supplier_months(page, months)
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
        row = json.loads(fixture.read_text(encoding="utf8"))["rows"][-1]
        months = reference_months(fixture)
        with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
            for name in ("index.html", "manifest.webmanifest", "sw.js"):
                shutil.copy(ROOT / name, folder)
            for name in ("app", "data"):
                shutil.copytree(ROOT / name, Path(folder) / name)
            with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=folder)) as server:
                threading.Thread(target=server.serve_forever, daemon=True).start()
                browser = pw.chromium.launch(channel="chrome", headless=True)
                for width, height in ((390, 844), (1440, 960)):
                    check(browser, f"http://127.0.0.1:{server.server_port}/", width, height, key, row, months)
                browser.close()
                server.shutdown()
    except Exception as exc:
        tb = exc.__traceback__
        while tb.tb_next and tb.tb_next.tb_frame.f_code.co_filename == __file__:
            tb = tb.tb_next
        raise SystemExit(f"Browser smoke failed, {type(exc).__name__}, line {tb.tb_lineno}") from None

