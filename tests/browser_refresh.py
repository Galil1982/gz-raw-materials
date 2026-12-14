"""Exercise the permanent URL in fresh Chrome contexts, with a real worker.
Run python tests/browser_refresh.py (disposable fixture), or add --live for Pages.
Never reads a user's browser or app credentials.
"""
import argparse
from contextlib import contextmanager
from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import tempfile
import threading
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from browser_labor import ROOT, LIVE, Handler


@contextmanager
def site(live):
    if live:
        yield LIVE, None
        return
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "materials"
        path.mkdir()
        for name in ("index.html", "sw.js", "manifest.webmanifest"):
            shutil.copyfile(ROOT / name, path / name)
        for name in ("app", "data"):
            shutil.copytree(ROOT / name, path / name)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=folder)) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                yield f"http://127.0.0.1:{server.server_port}/materials/", path
            finally:
                server.shutdown()
                worker.join()


def exercise(ctx, base, fixture):
    page = ctx.new_page()
    issues = []
    page.set_default_timeout(35000)
    page.on("pageerror", lambda _: issues.append("script"))
    ctx.on("request", lambda r: issues.append("network") if (
        not r.url.startswith(base) or r.method != "GET" or r.post_data is not None or
        "qa-local-only" in r.url or "view=" in r.url) else None)
    page.goto(base + "#supplier-details", wait_until="networkidle")
    page.wait_for_function('() => navigator.serviceWorker.controller !== null')
    p = page.locator
    p("#qc-demand").fill("6.5")
    p("#qc-mw").fill("60")
    p("#qc-total").wait_for()
    url = page.url
    assert urlsplit(url).fragment == "supplier-details"
    page.evaluate("""async () => {
      localStorage.setItem('gz_refreshSentinel','qa-local-only');
      await (await caches.open('unrelated')).put('/other-site',new Response('keep'));
      await (await caches.open('gz-v5.2-quick')).put('./old-item',new Response('stale'));
    }""")

    def intact():
        p("#qc-total").wait_for()
        assert page.url == url and p("#qc-demand").input_value() == "6.5"
        assert p("#qc-mw").input_value() == "60"
        assert page.evaluate("localStorage.getItem('gz_refreshSentinel')==='qa-local-only'")
        assert page.evaluate("async () => !!await caches.match('/other-site')")
        assert not issues, issues

    def failed_refresh():
        p("#refresh").click()
        page.wait_for_function("""() => !document.getElementById('refresh').disabled &&
           document.getElementById('refresh-state').innerText.includes("לא הושלם")""")
        intact()

    def reload_button():
        with page.expect_navigation(wait_until="load", timeout=85000):
            p("#refresh").click()
        page.wait_for_load_state("networkidle")
        intact()
        assert page.evaluate("async () => !await caches.match('./old-item')")

    if fixture:
        # A corrupt market file must never replace the previously checked snapshot.
        target = fixture / "data/cny_usd.json"
        raw = target.read_bytes()
        target.write_text("{}")
        # An ordinary online read must not overwrite the last offline snapshot.
        assert page.evaluate("""async () => {
            const addr='data/cny_usd.json?v='+META.series.cny_usd.sha256.slice(0,16);
            const response=await fetch(addr);
            return (await response.text())==='{}' && (await (await caches.match(addr)).json()).rows.length>1;
        }""")
        failed_refresh()
        target.write_bytes(raw)
        assert page.evaluate("async () => !!await caches.match('./old-item')")
        print("PASS refresh rejected an inconsistent release without evicting the old copy")
        with (fixture / "app/style.css").open("a") as f:
            f.write("\n:root{--test-release: updated}\n")
        with (fixture / "app/app.js").open("a") as f:
            f.write("\ndocument.documentElement.dataset.testRelease='updated';\n")
        html = fixture / "index.html"
        html.write_text(html.read_text().replace("<body>", '<body data-release="updated">'))
        meta = fixture / "data/latest.json"
        d = json.loads(meta.read_text())
        d["testRelease"] = "updated"
        meta.write_text(json.dumps(d))
        assert not page.evaluate("document.body.dataset.release")
    reload_button()
    if fixture:
        assert page.evaluate("""() => document.body.dataset.release==='updated' &&
          getComputedStyle(document.documentElement).getPropertyValue('--test-release').trim()==='updated' &&
          document.documentElement.dataset.testRelease==='updated' && META.testRelease==='updated'""")
        print("PASS same-link HTML, CSS, JavaScript and data update")
    ctx.set_offline(True)
    failed_refresh()
    page.reload(wait_until="networkidle")
    intact()
    ctx.set_offline(False)
    if fixture:
        # A real worker update uses the same URL as the previous worker.
        with (fixture / "sw.js").open("a") as f:
            f.write("\n// new worker build for test\n")
    reload_button()
    print("PASS same URL, retained settings, isolated cache cleanup, offline reopening and retry")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Assertions required")
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    with site(args.live) as (base, fixture), sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        exercise(browser.new_context(viewport=dict(width=390, height=844)), base, fixture)
        browser.close()

