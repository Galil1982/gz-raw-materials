"""Exercise the real private-series loader in Chromium with disposable fixtures.

The fixture key and prices are synthetic. No production key or source protection
is accessed. Run directly, or through publish_data.py --browser.
"""
import functools
import hashlib
import http.server
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
from datetime import date

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cryptography.hazmat.primitives.asymmetric import ec
from playwright.sync_api import sync_playwright
import close_history
import closing
import fetch
import publish_data as pub

ROOT = Path(__file__).resolve().parents[1]
STAMP = "2025-02-12T12:00:00Z"
VALUES = {date(2019, 1, 2): 900.0, date(2025, 2, 10): 995.0,
          date(2025, 2, 11): 1000.0}
RECENT = {date(2025, 2, 10): 995.0, date(2025, 2, 11): 1000.0,
          date(2025, 2, 12): 1002.5}


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def fixture(root, recipient):
    raw, published = root / "raw", root / "site" / "data"
    raw.mkdir()
    meta = pub.close_files(raw, VALUES, STAMP)
    public = {"id": "jtgroup", "unit": "CNY/share", "rows": [
        {"date": "2025-02-11", "value": 10.0, "source": "Synthetic fixture"}]}
    fetch.write_json(raw / "jtgroup.json", public)
    (raw / "jtgroup.csv").write_text("date,value,source\n2025-02-11,10.0,Synthetic fixture\n")
    fetch.write_json(raw / "latest.json", {"updated_at": "2025-02-12 12:00 UTC", "series": {
        "jtgroup": {"status": "OK", "unit": "CNY/share", "rows": 1,
                    "first": "2025-02-11", "last": "2025-02-11", "collected_at": STAMP}}})
    pub.prepare(raw, published, recipient, meta)
    previous = close_history.load_snapshot(published, pub.enc(recipient))
    bundle = close_history.extend(previous, RECENT, STAMP, recipient, pub.seal)
    return raw, published, bundle


def main():
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        key = ec.generate_private_key(ec.SECP256R1())
        recipient = pub.public(key)
        local = pub.enc(key.private_numbers().private_value.to_bytes(32, "big"))
        raw, data, bundle = fixture(root, recipient)
        site = root / "site"
        (site / "app").mkdir()
        shutil.copyfile(ROOT / "app/market.js", site / "app/market.js")
        (site / "index.html").write_text('''<!doctype html><html lang="he" dir="rtl">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>בדיקת היסטוריה</title><pre id="result">טוען</pre>
<script src="app/market.js"></script><script>
Market.load([{id:"lme_cu_close"},{id:"jtgroup"}]).then(result=>{
window.historyResult=result;document.getElementById("result").textContent="מוכן";
}).catch(error=>{window.historyError=String(error);document.getElementById("result").textContent="כשל";});
</script></html>''', encoding="utf-8")
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(site)))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}/"
        original = {p.name: p.read_bytes() for p in data.iterdir()}
        try:
            with sync_playwright() as p:
                executable = os.environ.get("CHROMIUM_PATH")
                options = {"headless": True}
                if executable:
                    options["executable_path"] = executable
                browser = p.chromium.launch(**options)
                for width, height in ((1280, 800), (390, 844)):
                    for name, content in original.items():
                        (data / name).write_bytes(content)
                    context = browser.new_context(viewport={"width": width, "height": height})
                    page = context.new_page()
                    page.goto(base + "#view=" + local)
                    page.wait_for_function("window.historyResult || window.historyError")
                    assert page.evaluate("historyResult.data.lme_cu_close.d.length") == 3
                    assert page.evaluate("location.hash") == ""
                    assert page.evaluate("historyResult.data.lme_cu_close.d[0]") == "2019-01-02"
                    pub.prepare(raw, data, recipient, bundle["meta"], bundle)
                    page.reload()
                    page.wait_for_function("window.historyResult || window.historyError")
                    result = page.evaluate("({d:historyResult.data.lme_cu_close.d,v:historyResult.data.lme_cu_close.v,missing:historyResult.missing.length})")
                    assert result == {"d": ["2019-01-02", "2025-02-10", "2025-02-11", "2025-02-12"],
                                      "v": [900, 995, 1000, 1002.5], "missing": 0}, result
                    # Repeated reloads neither duplicate rows nor lose the local view.
                    page.reload()
                    page.wait_for_function("window.historyResult || window.historyError")
                    assert page.evaluate("historyResult.data.lme_cu_close.d.length") == 4
                    # A validly prepared fixture with a conflicting historical anchor
                    # must still be rejected by the ordinary authorized loader.
                    payload = json.loads(bundle["json"])
                    conflicting = close_history.document({date(2025, 2, 11): 999.0, date(2025, 2, 12): 1002.5})
                    payload["parts"][-1]["box"] = pub.seal(close_history.canonical(conflicting), recipient, closing.CLOSE + ".json")
                    damaged = close_history.canonical(payload)
                    (data / (closing.CLOSE + ".json")).write_bytes(damaged)
                    manifest = json.loads((data / "latest.json").read_text())
                    manifest["series"][closing.CLOSE]["sha256"] = hashlib.sha256(damaged).hexdigest()
                    fetch.write_json(data / "latest.json", manifest)
                    page.reload()
                    page.wait_for_function("window.historyResult || window.historyError")
                    assert page.evaluate("historyResult.data.lme_cu_close === undefined")
                    assert page.evaluate("historyResult.missing.length") == 1
                    context.close()
                    print(f"PASS Chromium {width}x{height}: legacy, retained 2019 history, new close, repeated load, conflicting overlap rejected")
                pub.prepare(raw, data, recipient, bundle["meta"], bundle)
                anonymous = browser.new_context()
                page = anonymous.new_page()
                page.goto(base)
                page.wait_for_function("window.historyResult || window.historyError")
                assert page.evaluate("historyResult.data.lme_cu_close === undefined")
                assert page.evaluate("historyResult.data.jtgroup.v[0]") == 10
                anonymous.close()
                browser.close()
                print("PASS anonymous browser: public fixture available, private history unavailable")
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
