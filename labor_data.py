"""Publish free public wage benchmarks. No supplier input is collected here."""
import csv
import io
import math
from datetime import datetime, timezone
from functools import cache
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

import labor_cn
import labor_tw
import labor_zj
import labor_il
import labor_fx
import labor_eu

EAST = ("east","west","central","northeast")
EU=tuple(labor_eu.COUNTRIES.values())
FX=tuple("EUR ILS CZK DKK HUF PLN RON SEK BGN HRK".split())
SOURCES = {
    "il":("CBS","ILS/month","monthly_wage"),
    **{country:("Eurostat","index 2020=100","hourly") for country in EU},
    "cn":("NBS","CNY/year","manufacturing"),
    **{region:("NBS","CNY/year","all_private") for region in EAST},
    "zj":("Zhejiang Statistics","CNY/year","manufacturing"),
    "tw":("NDC","index 2021=100","unit_cost")
}


def validate(name, rows, now):
    """Reject mixed frequency, scale changes, gaps, duplicates or future dates."""
    if not isinstance(rows,list) or len(rows)<2:
        raise ValueError(f"{name}: insufficient coverage")
    last = None
    for item in rows:
        period, value=item["period"],item["value"]
        u=urlsplit(item["source"])
        if u.scheme!="https" or not u.hostname:
            raise ValueError("Source missing")
        if type(value) not in (int,float) or not math.isfinite(value) or value<=0:
            raise ValueError(f"{name}: invalid number")
        if name in EU:
            if not re.fullmatch(r"20\d\d-Q[1-4]",period) or period>=f"{now.year}-Q{(now.month-1)//3+1}":
                raise ValueError("Invalid quarterly period")
            seq=int(period[:4])*4+int(period[-1])
        elif name in ("tw","il"):
            if not re.fullmatch(r"20\d\d-(?:0[1-9]|1[012])",period) or period>=now.strftime("%Y-%m"):
                raise ValueError("Bad period")
            seq=int(period[:4])*12+int(period[5:])
        else:
            if not re.fullmatch(r"20\d\d",period) or int(period)>=now.year or value!=int(value):
                raise ValueError("Bad annual wage")
            seq=int(period)
        if last is not None and seq!=last+1:
            raise ValueError(f"{name}: incomplete periods near {period}")
        last=seq
    if name!="zj" and rows[0]["period"]!=("2019-Q1" if name in EU else "2019-01" if name in ("tw","il") else "2019"):
        raise ValueError(f"{name}: missing first period")
    return rows


def build(prior,now,fetch_fx=labor_fx.download):
    stamp=now.strftime("%Y-%m-%d")
    output={"version":1,"checked":stamp,"series":{}}
    def attempt(names, collector):
        try:
            values=collector()
            for key in names:
                validate(key,values[key],now)
                previous=prior.get("series",{}).get(key,{}).get("rows",[])
                if previous and (values[key][-1]["period"]<previous[-1]["period"] or
                                 values[key][0]["period"]>previous[0]["period"]):
                    raise ValueError("Source lost coverage")
            for key in names:
                label,unit,kind=SOURCES[key]
                rows=values[key]
                output["series"][key]=dict(label=label,unit=unit,kind=kind,asof=stamp,
                                           status="ok",rows=rows)
                print("PASS labor",key,len(rows),rows[0]["period"],rows[-1]["period"],
                      [row["value"] for row in rows[-2:]])
        except Exception as exc:
            print("::warning::Labor source unavailable",names,type(exc).__name__,str(exc)[:180].replace("\n"," "))
            for key in names:
                previous=prior.get("series",{}).get(key,{})
                rows=previous.get("rows",[])
                if rows:
                    validate(key,rows,now)
                output["series"][key]={**previous,"status":"unavailable","rows":rows}
    attempt(["cn"],lambda:{"cn":labor_cn.collect()})
    attempt(EAST,labor_cn.collect_regions)
    attempt(["zj"],lambda:{"zj":labor_zj.collect()})
    attempt(["tw"],lambda:{"tw":labor_tw.collect()})
    attempt(["il"],lambda:{"il":labor_il.collect()})
    try:
        countries=labor_eu.collect()
    except Exception as e:
        print("::warning::Eurostat",type(e).__name__,str(e)[:100])
        countries={}
    for geo in EU:
        attempt([geo],lambda:countries)
    try:
        rates=labor_fx.collect(fetch_fx)
        output["fx"]={ccy:[{k:x[k] for k in ("period","value","days")} for x in rates[ccy]] for ccy in FX}
        output["fx_source"]=labor_fx.SOURCE
        output["fx_status"]="ok"
    except Exception as e:
        print("::warning::ECB currency cross check",type(e).__name__,str(e)[:100])
        output["fx_status"]="unavailable"
        output["fx"]=prior.get("fx",{})
        output["fx_source"]=labor_fx.SOURCE
    return output


def publish_quick_fx(root, strict=False, fetch_fx=None, today=None):
    """Publish daily reference quotes independently of monthly wage coverage."""
    today = today or datetime.now(timezone.utc).date()
    directory = root / "data"
    directory.mkdir(exist_ok=True, parents=True)
    path = directory / "quick_fx.json"
    doc = dict(version=1, source="ECB", checked=today.isoformat(),
               status="unavailable", rates={})
    prior = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    try:
        rates = labor_fx.parse_daily((fetch_fx or labor_fx.download)(), today, FX)
        for name in FX:
            rows = rates[name]
            previous = prior.get("rates", {}).get(name, [])
            if not rows or (previous and rows[-1][0] < previous[-1][0]):
                raise ValueError(f"ECB {name} lost daily coverage")
            print("PASS daily FX", name, len(rows), rows[0][0], rows[-1][0])
        doc.update(status="ok", rates=rates, collected_at=datetime.now(timezone.utc)
                   .isoformat(timespec="seconds").replace("+00:00", "Z"))
    except Exception as exc:
        if strict:
            raise
        doc.update(rates=prior.get("rates", {}), last_success=prior.get("last_success", prior.get("checked") if prior.get("status")=="ok" else None))
        if prior.get("collected_at"):
            doc["collected_at"] = prior["collected_at"]
        print("::warning::ECB daily FX unavailable", type(exc).__name__, str(exc)[:100])
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["currency", "date", "usd_per_unit", "source", "checked", "status"])
    count = 0
    for name, rows in doc["rates"].items():
        for day, value in rows:
            writer.writerow([name, day, value, doc["source"], doc["checked"], doc["status"]])
            count += 1
    path.write_text(json.dumps(doc, allow_nan=False, separators=(",", ":"))+"\n", encoding="utf-8")
    (directory / "quick_fx.csv").write_text(out.getvalue(), encoding="utf-8")
    print("Published daily FX rows:", count, doc["status"])


def publish(root,strict=False):
    directory=root/"data"
    directory.mkdir(exist_ok=True,parents=True)
    path=directory/"labor.json"
    prior=json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    # Reuse the same archive for both calculations within this run only.
    fetch_fx = cache(labor_fx.download)
    package=build(prior,datetime.now(timezone.utc),fetch_fx)
    out=io.StringIO()
    writer=csv.writer(out,lineterminator="\n")
    writer.writerow(["id","period","value","unit","status","asof","source","flag","days"])
    report=["","## מדדי עבודה ושכר","",
            "הנתונים משמשים מדדי השוואה. בסין מדובר בשכר שנתי ממוצע לעובד. בטייוואן מדובר במדד חודשי ליחידת תפוקה, בבסיס 2021=100.",
            "השוואת השכר האזורי כוללת את כלל הענפים הפרטיים העירוניים. מסמנים תנודות של מעל 15% בין פרסומים עוקבים. בטייוואן תשלומים עונתיים עשויים לגרום לתנודות חריפות.","",
            "| מדד | מקור | מצב | תצפיות | התחלה | סוף | בדיקה מוצלחת | קפיצות |",
            "|---|---|---|---:|---|---|---|---:|"]
    count=0
    for name,entry in package["series"].items():
        rows=entry["rows"]
        for row in rows:
            writer.writerow([name,row["period"],row["value"],entry["unit"],entry["status"],entry["asof"],row["source"],row.get("status",""),""])
            count+=1
        jumps=sum(abs(a["value"]/b["value"]-1)>0.15 for a,b in zip(rows[1:],rows))
        report.append(f"| {name} | {SOURCES[name][0]} | {entry['status']} | {len(rows)} | "
                      f"{rows[0]['period'] if rows else '-'} | {rows[-1]['period'] if rows else '-'} | {entry.get('asof','-')} | {jumps} |")
    report.extend(["","הלמ״ס בישראל מפרסמת שכר חודשי ממוצע למשרת שכיר בתעשייה. מדדי Eurostat מציגים עלות מעסיק נומינלית לשעת עבודה בתעשייה, כולל עלויות נלוות, מתוקנת לימי עבודה. המרה לדולר לפי ממוצע השערים היומיים באותה תקופה. סימוני המקור נשמרים בנתונים.",
                   "", f"ECB · {package['fx_status']} · {len(package['fx'])} סדרות המרה לשקל ולמטבעות אירופה. בסין ובטייוואן נעשה שימוש בשערי FRED מקובצי האתר."])
    for code, rows in package["fx"].items():
        for row in rows:
            writer.writerow(["fx_"+code,row["period"],row["value"],"USD/"+code,package['fx_status'],package['checked'] if package['fx_status']=="ok" else "",package['fx_source'],"",row["days"]])
            count+=1
    assert len(list(csv.DictReader(io.StringIO(out.getvalue()))))==count
    if strict and (package["fx_status"]!="ok" or any(entry["status"]!="ok" for entry in package["series"].values())):
        raise ValueError("Incomplete benchmark release")
    publish_quick_fx(root, strict, fetch_fx)
    path.write_text(json.dumps(package,ensure_ascii=False,allow_nan=False,indent=1)+"\n",encoding="utf-8")
    (directory/"labor.csv").write_text(out.getvalue(),encoding="utf-8")
    (root/"labor_report.md").write_text("\n".join(report)+"\n",encoding="utf-8")
    print("Published labor rows:",count)


if __name__=='__main__':
    import sys
    task = publish_quick_fx if "--quick-fx-only" in sys.argv else publish
    task(Path(__file__).resolve().parent,"--strict" in sys.argv)
