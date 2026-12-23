"""Smoke-test the isolated commodities/FX dashboard without touching live sites."""
from decimal import Decimal
from urllib.parse import urlsplit
import json
from playwright.sync_api import sync_playwright
from browser_labor import site

def test(page, base):
    errs=[]
    page.on("pageerror",lambda error:errs.append(str(error)))
    page.goto(base+"#overview",wait_until="networkidle")
    page.locator('#ov-cards .ov-card').first.wait_for()
    cards=page.locator("#ov-cards .ov-card")
    assert cards.count()==4, cards.count()
    assert page.locator('section[data-view="home"]').is_hidden()
    assert page.locator('section[data-view="overview"]').is_visible()
    assert "חו״ג ומט״ח" in page.locator(".overview-heading").inner_text()
    # Independent monthly baseline for publicly visible PP.
    rows=json.loads(page.request.get(base+"data/dce_pp.json").body())["rows"]
    last=rows[-1]
    baseline=next(r for r in reversed(rows) if r["date"][:7]<last["date"][:7])
    expected=(Decimal(str(last["value"]))/Decimal(str(baseline["value"]))-1)*100
    pp=cards.filter(has_text="פוליפרופילן")
    assert pp.count()==1
    assert f"{expected:+.2f}%" in pp.inner_text(), (expected,pp.inner_text())
    # Both currency directions must be physically meaningful.
    fx=json.loads(page.request.get(base+"data/quick_fx.json").body())
    ils=fx["rates"]["ILS"][-1][1]
    usdils=1/ils
    if not cards.filter(has_text="דולר / שקל").count():
        print("DASH_DIAG", json.dumps({"cards": [c.inner_text() for c in cards.all()], "errors": errs, "route": page.url, "quick_fx": list(fx["rates"].keys())},ensure_ascii=False),flush=True)
    text=cards.filter(has_text="דולר / שקל").inner_text(timeout=5000)
    assert f"{usdils:.4f}" in text
    # Change one card only; selected item persists without modifying homepage.
    first=cards.first
    before=[c.inner_text() for c in cards.all()]
    first.locator(".ov-edit").click()
    first.locator("select.ov-picker").select_option("jtgroup")
    assert cards.first.locator("strong").inner_text()=="מניית Jintian"
    assert cards.count()==4
    assert "חומרי גלם" in page.locator('section[data-view="home"]').inner_text()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),"horizontal overflow"
    page.reload(wait_until="networkidle")
    assert cards.first.locator("strong").inner_text()=="מניית Jintian"
    page.locator("#ov-period").select_option("3M")
    assert page.locator("#ov-chart canvas").count()>0
    assert not errs, errs

with site(False) as base,sync_playwright() as pw:
    browser=pw.chromium.launch(channel="chrome",headless=True)
    for width,height in ((390,844),(1440,960)):
        context=browser.new_context(viewport={"width":width,"height":height},service_workers="block")
        try:
            test(context.new_page(),base)
            print("PASS overview Chrome",width,height)
        finally:context.close()
    browser.close()
