"""Local Chrome smoke test. Only use an ephemeral test key and an external fixture."""
import json
import os
import re
import shutil
import tempfile
import threading
from datetime import date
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

def check(browser, base, width, height, key, row):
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
        close.click()
        page.wait_for_url(base + "#prices")
        loc("#pr-sub").wait_for()
        assert day in loc("#pr-sub").inner_text() and "סגירה" in loc("#pr-sub").inner_text()
        codes = loc("#pr-ranges button[data-r]").evaluate_all("buttons => buttons.map(b => b.dataset.r)")
        assert set("1W 1M 3M 1Y 3Y 5Y ALL CUSTOM".split()) <= set(codes)
        for code in codes:
            button = loc(f'#pr-ranges button[data-r="{code}"]')
            button.click()
            assert button.get_attribute("aria-pressed") == "true" and not issues
        loc('#pr-tiles .tile[data-id="lme_cu_3m"]').click()
        loc('#pr-ranges button[data-r="ALL"]').click()
        loc("#pr-chart canvas").first.wait_for()
        assert "2019" in loc("#pr-kpis").inner_text()
        for view, selector in [("compare", "#cmp-table tbody tr"), ("supplier", "#sp-rows select"), ("home", "#home-tiles")]:
            loc(f'#tabs [data-view="{view}"]').click()
            loc(selector).first.wait_for()
            assert not issues
        loc("#refresh").click()
        loc("#refresh:enabled").wait_for()
        assert expected in close.locator(".v").inner_text()
        page.reload(wait_until="networkidle")
        assert expected in close.locator(".v").inner_text() and not issues
    context.close()
    print(f"PASS Chrome {width}x{height} public, private, periods, comparison, supplier, refresh")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Assertions must be enabled")
    try:
        key = os.environ.pop("GZ_TEST_KEY")
        assert re.fullmatch(r"[A-Za-z0-9_-]{43}", key)
        row = json.loads(Path(os.environ["GZ_TEST_FIXTURE"]).read_text(encoding="utf8"))["rows"][-1]
        with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
            for name in ("index.html", "manifest.webmanifest", "sw.js"):
                shutil.copy(ROOT / name, folder)
            for name in ("app", "data"):
                shutil.copytree(ROOT / name, Path(folder) / name)
            with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=folder)) as server:
                threading.Thread(target=server.serve_forever, daemon=True).start()
                browser = pw.chromium.launch(channel="chrome", headless=True)
                for width, height in ((390, 844), (1440, 960)):
                    check(browser, f"http://127.0.0.1:{server.server_port}/", width, height, key, row)
                browser.close()
                server.shutdown()
    except Exception as exc:
        tb = exc.__traceback__
        while tb.tb_next and tb.tb_next.tb_frame.f_code.co_filename == __file__:
            tb = tb.tb_next
        raise SystemExit(f"Browser smoke failed, {type(exc).__name__}, line {tb.tb_lineno}") from None
