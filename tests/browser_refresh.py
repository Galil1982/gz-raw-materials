"""Remote CI refresh regression with a real worker and a disposable localhost app.

python tests/browser_refresh.py
The trusted production popup URL is fulfilled with a local protocol fixture.
No real bridge, GitHub dispatch, personal browser profile or credentials are used.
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
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from playwright.sync_api import sync_playwright

from browser_labor import ROOT, Handler

BRIDGE_ORIGIN = "https://gz-raw-materials.galil694907.chatgpt.site"


@contextmanager
def site():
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


def bridge_html(parent_origin):
    return """<!doctype html><html><head><meta charset="utf-8">
<link rel="icon" href="data:,"><title>Refresh protocol fixture</title></head>
<body><p>Controlled refresh fixture — no collection is dispatched.</p><script>
"use strict";
const parentOrigin = __PARENT_ORIGIN__;
const requestId = new URLSearchParams(location.hash.slice(1)).get("request");
window.refreshFixture = {
  starts: [],
  ready() {
    window.opener.postMessage({type:"gz-refresh-ready", request_id:requestId}, parentOrigin);
  },
  send(state, runId) {
    window.opener.postMessage({
      type:"gz-refresh-state", request_id:requestId, state, run_id:runId
    }, parentOrigin);
  }
};
window.addEventListener("message", event => {
  if(event.origin !== parentOrigin || event.source !== window.opener ||
     event.data?.type !== "gz-refresh-start" || event.data.request_id !== requestId) return;
  window.refreshFixture.starts.push(event.data);
});
</script></body></html>""".replace("__PARENT_ORIGIN__", json.dumps(parent_origin))


def exercise(ctx, base, fixture):
    assert urlsplit(base).hostname == "127.0.0.1"
    origin = f"{urlsplit(base).scheme}://{urlsplit(base).netloc}"
    issues, bridge_requests, request_ids = [], [], set()
    fixture_html = bridge_html(origin)

    def allowed(request):
        parsed = urlsplit(request.url)
        is_bridge = (
            f"{parsed.scheme}://{parsed.netloc}" == BRIDGE_ORIGIN
            and parsed.path == "/refresh" and not parsed.query
        )
        return (
            request.method == "GET" and request.post_data is None
            and (request.url.startswith(base) or is_bridge)
            and "qa-local-only" not in request.url and "view=" not in request.url
        )

    def restrict(route):
        request = route.request
        if not allowed(request):
            issues.append("unexpected network")
            return route.abort()
        if request.url.startswith(BRIDGE_ORIGIN + "/"):
            bridge_requests.append(request.url)
            return route.fulfill(status=200, content_type="text/html", body=fixture_html)
        return route.continue_()

    # Context routing covers the first popup navigation. Nothing reaches the live bridge.
    ctx.route("**/*", restrict)
    ctx.on("request", lambda r: issues.append("unexpected request") if not allowed(r) else None)
    page = ctx.new_page()
    page.set_default_timeout(35000)
    page.on("pageerror", lambda _: issues.append("script"))
    page.on("websocket", lambda _: issues.append("socket"))
    latest = fixture / "data/latest.json"

    def marker(run_id):
        manifest = json.loads(latest.read_text())
        manifest["collection_run_id"] = run_id
        latest.write_text(json.dumps(manifest))

    marker("910000000")
    original = json.loads(latest.read_text())
    page.goto(base + "#supplier-details", wait_until="networkidle")
    page.wait_for_function("() => navigator.serviceWorker.controller !== null")
    p = page.locator
    p("#qc-demand").fill("6.5")
    p("#qc-mw").fill("60")
    p("#qc-total").wait_for()
    url = page.url
    assert urlsplit(url).fragment == "supplier-details"
    assert not bridge_requests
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

    def snapshot():
        return page.evaluate("""async () => {
          const root = new URL("./",location.href).href;
          const pointer = await caches.open("gz-materials:"+root+":current");
          return (await pointer.match(root)).text();
        }""")

    def status(text, enabled=True):
        page.wait_for_function("""({text,enabled}) =>
          document.getElementById('refresh-state').innerText.includes(text) &&
          document.getElementById('refresh').disabled === !enabled
        """, arg=dict(text=text, enabled=enabled))

    def request(run_id):
        with page.expect_popup() as opened:
            p("#refresh").click()
        popup = opened.value
        popup.set_default_timeout(35000)
        popup.on("pageerror", lambda _: issues.append("popup script"))
        popup.wait_for_function("() => !!window.refreshFixture")
        parsed = urlsplit(popup.url)
        assert f"{parsed.scheme}://{parsed.netloc}" == BRIDGE_ORIGIN
        assert parsed.path == "/refresh" and not parsed.query
        request_id = parse_qs(parsed.fragment)["request"][0]
        assert str(UUID(request_id)) == request_id and UUID(request_id).version == 4
        assert request_id not in request_ids
        request_ids.add(request_id)
        popup.evaluate("() => { refreshFixture.ready(); refreshFixture.ready(); }")
        popup.wait_for_function("() => refreshFixture.starts.length > 0")
        popup.evaluate("id => refreshFixture.send('collecting',id)", run_id)
        status("אוסף נתונים", enabled=False)
        # Duplicate ready messages must never create a second collection request.
        assert popup.evaluate("refreshFixture.starts") == [
            dict(type="gz-refresh-start", request_id=request_id)
        ]
        return popup

    def published(popup, run_id):
        popup.evaluate("id => refreshFixture.send('published',id)", run_id)

    def reload_after_publication(popup, run_id):
        with page.expect_navigation(wait_until="load", timeout=85000):
            published(popup, run_id)
        page.wait_for_load_state("networkidle")
        intact()
        assert page.evaluate("META.collection_run_id") == run_id
        assert page.evaluate("async () => !await caches.match('./old-item')")
        # Successful refresh may close its own popup before the main page reloads.
        if not popup.is_closed():
            popup.close()

    previous_snapshot = snapshot()
    popup = request("910000001")
    published(popup, "910000001")
    status("לא ניתן לאמת שהנתונים")
    intact()
    assert page.evaluate("META.collection_run_id") == "910000000"
    assert snapshot() == previous_snapshot
    before = len(bridge_requests)
    p("#refresh").click()
    status("לא נשלחה בקשה חדשה")
    assert len(bridge_requests) == before
    assert len(popup.evaluate("refreshFixture.starts")) == 1
    popup.close()
    status("חלון הרענון נסגר")
    print("PASS exact popup handshake, one start, stale run rejection and no duplicate retry")

    # A matching run marker cannot make a corrupt market file replace the old snapshot.
    marker("910000002")
    target = fixture / "data/cny_usd.json"
    raw = target.read_bytes()
    target.write_text("{}")
    assert page.evaluate("""async () => {
        const addr='data/cny_usd.json?v='+META.series.cny_usd.sha256.slice(0,16);
        const response=await fetch(addr);
        return (await response.text())==='{}' &&
          (await (await caches.match(addr)).json()).rows.length>1;
    }""")
    popup = request("910000002")
    published(popup, "910000002")
    status("טעינתם לאפליקציה לא הושלמה")
    intact()
    assert snapshot() == previous_snapshot
    assert page.evaluate("async () => !!await caches.match('./old-item')")
    target.write_bytes(raw)
    print("PASS matching-run corrupt release rejected without evicting the checked snapshot")

    with (fixture / "app/style.css").open("a") as f:
        f.write("\n:root{--test-release: updated}\n")
    with (fixture / "app/app.js").open("a") as f:
        f.write("\ndocument.documentElement.dataset.testRelease='updated';\n")
    html = fixture / "index.html"
    source = html.read_text()
    assert "<body>" in source
    html.write_text(source.replace("<body>", '<body data-release="updated">', 1))
    manifest = json.loads(latest.read_text())
    manifest["testRelease"] = "updated"
    latest.write_text(json.dumps(manifest))
    assert not page.evaluate("document.body.dataset.release")
    # A late confirmed result for this same request recovers without another start.
    assert len(popup.evaluate("refreshFixture.starts")) == 1
    reload_after_publication(popup, "910000002")
    assert page.evaluate("""() => document.body.dataset.release==='updated' &&
      getComputedStyle(document.documentElement).getPropertyValue('--test-release').trim()==='updated' &&
      document.documentElement.dataset.testRelease==='updated' && META.testRelease==='updated'""")
    assert page.evaluate("META.updated_at") == original["updated_at"]
    assert page.evaluate("""Object.fromEntries(Object.entries(META.series)
      .map(([id,entry])=>[id,entry.collected_at??null]))""") == {
        sid: entry.get("collected_at") for sid, entry in original["series"].items()
    }
    print("PASS late publication updates same-link HTML/CSS/JS/data and preserves source times")

    ctx.set_offline(True)
    before = len(bridge_requests)
    p("#refresh").click()
    status("אין חיבור לרשת")
    assert len(bridge_requests) == before
    intact()
    page.reload(wait_until="networkidle")
    intact()
    assert page.evaluate("META.collection_run_id") == "910000002"
    ctx.set_offline(False)

    # A real worker update uses the same URL and the next explicit request remains usable.
    with (fixture / "sw.js").open("a") as f:
        f.write("\n// new worker build for test\n")
    marker("910000003")
    popup = request("910000003")
    reload_after_publication(popup, "910000003")
    assert len(request_ids) == 3 and len(bridge_requests) == 3
    print("PASS retained settings, isolated cleanup, offline reopening and explicit retry")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Assertions required")
    argparse.ArgumentParser(description=__doc__).parse_args()
    with site() as (base, fixture), sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        exercise(browser.new_context(viewport=dict(width=390, height=844)), base, fixture)
        browser.close()
