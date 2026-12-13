"""Publish free public wage benchmarks. No supplier input is collected here."""
import csv
import io
import math
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

import labor_cn
import labor_tw
import labor_zj

EAST = ("east","west","central","northeast")
SOURCES = {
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
        if name=="tw":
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
    if name!="zj" and rows[0]["period"]!=("2019-01" if name=="tw" else "2019"):
        raise ValueError(f"{name}: missing first period")
    return rows


def build(prior,now):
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
    return output


def publish(root,strict=False):
    directory=root/"data"
    directory.mkdir(exist_ok=True,parents=True)
    path=directory/"labor.json"
    prior=json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    package=build(prior,datetime.now(timezone.utc))
    out=io.StringIO()
    writer=csv.writer(out,lineterminator="\n")
    writer.writerow(["id","period","value","unit","status","asof","source"])
    report=["","## מדדי עבודה ושכר","",
            "הנתונים משמשים מדדי השוואה. בסין מדובר בשכר שנתי ממוצע לעובד. בטייוואן מדובר במדד חודשי ליחידת תפוקה, בבסיס 2021=100.",
            "השוואת השכר האזורי כוללת את כלל הענפים הפרטיים העירוניים. מסמנים תנודות של מעל 15% בין פרסומים עוקבים. בטייוואן תשלומים עונתיים עשויים לגרום לתנודות חריפות.","",
            "| מדד | מקור | מצב | תצפיות | התחלה | סוף | בדיקה מוצלחת | קפיצות |",
            "|---|---|---|---:|---|---|---|---:|"]
    count=0
    for name,entry in package["series"].items():
        rows=entry["rows"]
        for row in rows:
            writer.writerow([name,row["period"],row["value"],entry["unit"],entry["status"],entry["asof"],row["source"]])
            count+=1
        jumps=sum(abs(a["value"]/b["value"]-1)>0.15 for a,b in zip(rows[1:],rows))
        report.append(f"| {name} | {SOURCES[name][0]} | {entry['status']} | {len(rows)} | "
                      f"{rows[0]['period'] if rows else '-'} | {rows[-1]['period'] if rows else '-'} | {entry.get('asof','-')} | {jumps} |")
    assert len(list(csv.DictReader(io.StringIO(out.getvalue()))))==count
    if strict and any(entry["status"]!="ok" for entry in package["series"].values()):
        raise ValueError("Incomplete benchmark release")
    path.write_text(json.dumps(package,ensure_ascii=False,allow_nan=False,indent=1)+"\n",encoding="utf-8")
    (directory/"labor.csv").write_text(out.getvalue(),encoding="utf-8")
    (root/"labor_report.md").write_text("\n".join(report)+"\n",encoding="utf-8")
    print("Published labor rows:",count)


if __name__=='__main__':
    import sys
    publish(Path(__file__).resolve().parent,"--strict" in sys.argv)
