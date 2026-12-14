"""Exercise the public supplier calculator with isolated, disposable browser profiles.

python tests/browser_labor.py [--live] [--webkit]
No personal links, user profiles, or credentials are read by this test.
"""
import argparse
from contextlib import contextmanager
from decimal import Decimal as D, ROUND_HALF_UP
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import shutil
import tempfile
import threading
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
LIVE = "https://galil1982.github.io/gz-raw-materials/"


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextmanager
def site(live):
    if live:
        yield LIVE
        return
    with tempfile.TemporaryDirectory() as folder:
        for name in ("index.html", "manifest.webmanifest", "sw.js"):
            shutil.copyfile(ROOT / name, Path(folder) / name)
        for name in ("app", "data"):
            shutil.copytree(ROOT / name, Path(folder) / name)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=folder)) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                yield f"http://127.0.0.1:{server.server_port}/"
            finally:
                server.shutdown()
                worker.join()


def signed(ratio):
    n = (ratio * 100).quantize(D("0.01"), rounding=ROUND_HALF_UP)
    return ("+" if ratio > 0 else "") + f"{n:.2f}%"


def normalized(loc):
    return re.sub(r"[\s\u200e\u200f\u2066-\u2069]", "", loc.inner_text()).replace("−", "-")


def annual_fx(rows, year):
    known = {r["date"]:r["value"] for r in rows if r["date"][:4] == year}
    assert len({d[:7] for d in known}) == 12
    return sum(known.values(), D(0)) / len(known)


def exercise(context, base):
    failures, replies = [], {}
    locked = False

    def restrict(route):
        q = route.request
        # No communication at all while editing synthetic supplier details.
        if locked or q.method != "GET" or q.post_data is not None or not q.url.startswith(base):
            failures.append("network")
            return route.abort()
        return route.continue_()

    def remember(response):
        for name in ("labor", "cny_usd"):
            if urlsplit(response.url).path == urlsplit(base).path + f"data/{name}.json":
                replies[name] = response

    context.route("**/*", restrict)
    context.set_default_timeout(15000)
    page = context.new_page()
    page.on("pageerror", lambda _: failures.append("script"))
    page.on("response", remember)
    page.on("websocket", lambda _: failures.append("socket"))
    loc = page.locator
    panel, toggle = loc("#lb-panel"), loc("#lb-toggle")
    country, area = loc("#lb-country"), loc("#lb-area")
    start, end, weight = loc("#lb-from"), loc("#lb-to"), loc("#lb-weight")
    total = loc("#sp-result .nums .nb .v").first
    reverse = loc("#sp-result #lb-reverse")
    remove = loc("#sp-rows button[data-del]")

    def no_total():
        assert not total.is_visible() and not reverse.is_visible()

    def layout():
        assert not failures
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def payload(name):
        r = replies[name]
        assert r.ok
        return json.loads(r.body(), parse_float=D, parse_int=D)

    def check_series(name):
        first, last = start.input_value(), end.input_value()
        rows = series[name]["rows"]
        values = {r["period"]:r["value"] for r in rows}
        assert first < last and last == rows[-1]["period"]
        assert first == str(int(last[:4])-1) + last[4:]
        ratio = values[last] / values[first]
        assert signed(ratio-1) in normalized(loc("#lb-local"))
        total.wait_for()
        layout()
        return first, last, ratio

    page.goto(base, wait_until="networkidle")
    loc('#home-tiles [data-id="cny_usd"]').wait_for()
    assert not loc('#home-tiles [data-id="lme_cu_3m"]').count()
    loc('#tabs [data-view="supplier"]').click()
    page.goto(base+"#calculator", wait_until="networkidle")
    toggle.wait_for()
    assert panel.is_hidden()
    remove.first.wait_for()
    for _ in range(remove.count()):
        remove.first.click()
    assert not remove.count()
    no_total()
    toggle.click()
    country.wait_for()
    page.wait_for_load_state("networkidle")
    series, daily = payload("labor")["series"], payload("cny_usd")["rows"]
    locked = True
    country.select_option("cn")
    area.select_option("cn")
    weight.fill("20")
    first, last, ratio = check_series("cn")
    fx = annual_fx(daily, last) / annual_fx(daily, first)
    contribution = (ratio*fx-1) * D("0.2")
    assert normalized(total) == signed(contribution)
    assert not reverse.is_visible()
    loc("#sp-demand").fill("5")
    reverse.wait_for()
    assert signed(D("1.25")/fx-1).lstrip("+") in normalized(reverse)
    extra = loc("#lb-extra")
    if not extra.evaluate("e => e.open"):
        extra.locator("summary").click()
    loc("#lb-claim").fill("8")
    assert normalized(total) == signed(contribution)
    loc("#lb-prod").fill("4")
    assert normalized(total) == signed((ratio*fx/D("1.04")-1)*D("0.2"))
    assert signed(D("1.25")*D("1.04")/fx-1).lstrip("+") in normalized(reverse)
    layout()
    locked = False
    page.reload(wait_until="networkidle")
    panel.wait_for()
    assert not failures and not remove.count() and country.input_value() == "cn"
    assert weight.input_value() == "20" and loc("#sp-demand").input_value() == "5"
    assert loc("#lb-claim").input_value() == "8" and loc("#lb-prod").input_value() == "4"
    assert normalized(total) == signed((ratio*fx/D("1.04")-1)*D("0.2"))
    locked = True
    if not extra.evaluate("e => e.open"):
        extra.locator("summary").click()
    loc("#lb-prod").fill("")
    loc("#lb-claim").fill("")
    for region in ("zj", "east"):
        area.select_option(region)
        check_series(region)
    for code in ("il", "gr", "de", "it", "pl", "tw"):
        country.select_option(code)
        assert area.is_hidden()
        check_series(code)
        if code=="de" and start.locator('option[value="2021-Q4"]').count():
            de_rows=series["de"]["rows"]
            if any("b" in r.get("status","") and "2021-Q4"<r["period"]<end.input_value() for r in de_rows):
                start.select_option("2021-Q4")
                no_total()
                assert "שיטת" in loc("#lb-note").inner_text()
    if not extra.evaluate("e => e.open"):
        extra.locator("summary").click()
    assert loc("#lb-prod").is_hidden()
    first = start.input_value()
    start.select_option(end.input_value())
    no_total()
    start.select_option(first)
    total.wait_for()
    country.select_option("cn")
    area.select_option("cn")
    weight.fill("20")
    check_series("cn")
    loc("#sp-add").click()
    loc('#sp-rows select[data-k="id"]').select_option("cny_usd")
    loc('#sp-rows input[data-k="w"]').fill("5")
    confirm = loc("#lb-confirm")
    confirm.wait_for()
    assert not confirm.is_checked()
    no_total()
    confirm.check()
    total.wait_for()
    assert normalized(total) == signed(contribution + (fx-1)*D("0.05"))
    loc("#lb-only").check()
    assert normalized(total)==signed(contribution) and not remove.first.is_visible()
    loc("#lb-only").uncheck()
    no_total()
    confirm.check()
    weight.fill("96")
    no_total()
    country.select_option("it")
    weight.fill("20")
    assert confirm.is_visible() and not confirm.is_checked()
    no_total()
    country.select_option("cn")
    remove.first.click()
    weight.fill("20")
    total.wait_for()
    assert normalized(total) == signed(contribution)
    loc("#lb-store summary").click()
    loc("#lb-name").fill("QA local scenario")
    loc("#lb-save").click()
    assert loc("#lb-saved").is_visible()
    weight.fill("17")
    loc("#lb-saved").select_option("0")
    assert weight.input_value()=="20"
    loc("#lb-trend summary").click()
    loc("#lb-chart canvas").first.wait_for()
    assert loc("#lb-history tbody tr").count()==len(series["cn"]["rows"])
    layout()
    toggle.click()
    assert panel.is_hidden()
    no_total()
    page.wait_for_timeout(150)
    layout()
    page.close()
    assert not failures


def run(browser, base, label, options):
    context = browser.new_context(service_workers="block", **options)
    try:
        exercise(context, base)
    finally:
        context.close()
    print("PASS",label,"anonymous labor, regions, frequencies, FX, productivity, inverse, gaps, overlap, privacy, persistence")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--webkit", action="store_true")
    args = parser.parse_args()
    if not __debug__:
        raise SystemExit("Assertions required")
    with site(args.live) as base, sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True)
        for width, height in ((390,844), (1440,960)):
            run(chrome,base,f"Chrome {width}x{height}",{"viewport":dict(width=width,height=height)})
        chrome.close()
        if args.webkit:
            webkit = pw.webkit.launch(headless=True)
            run(webkit,base,"WebKit iPhone 13 viewport",pw.devices["iPhone 13"])
            webkit.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        tb = exc.__traceback__
        while tb.tb_next and tb.tb_next.tb_frame.f_code.co_filename == __file__:
            tb = tb.tb_next
        raise SystemExit(f"Labor browser check failed: {type(exc).__name__}, line {tb.tb_lineno}") from None

