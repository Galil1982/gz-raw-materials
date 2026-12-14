"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const Summary=require("../app/labor-summary.js");

const row=(period,value,status)=>({period,value,source:"https://example.org/statistics",
  ...(status===undefined?{}:{status})});
const pack=(id,kind,unit,rows)=>({version:1,checked:"2026-12-14",series:{[id]:{
  label:"Test statistical source",status:"ok",kind,unit,asof:"2026-12-14",rows}}});
const annual=()=>pack("cn","manufacturing","CNY/year",[row("2024",71467),row("2025",76055)]);
function monthly(id="tw"){
  const rows=Array.from({length:13},(_,index)=>{
    const date=new Date(Date.UTC(2025,8+index,1));
    return row(date.toISOString().slice(0,7),index===0?100:index===12?90:150);
  });
  return pack(id,id==="tw"?"unit_cost":"monthly_wage",id==="tw"?"index 2021=100":"ILS/month",rows);
}
function quarterly(){
  return pack("de","hourly","index 2020=100",[
    row("2025-Q2",100),row("2025-Q3",108),row("2025-Q4",120),row("2026-Q1",130),row("2026-Q2",110)]);
}
const describe=(pkg,id="cn")=>Summary.describe(pkg,id,"2026-05-15","2026-12-14");

test("China's 2025 wage change is background, never a May-to-December 2026 change",()=>{
  const pkg=annual(),before=JSON.stringify(pkg),s=describe(pkg);
  assert.equal(s.status,"ok");
  assert.equal(s.latestPeriod,"2025");assert.equal(s.previousPeriod,"2024");
  assert.equal(s.latestValue,76055);assert.equal(s.previousValue,71467);
  assert.ok(Math.abs(s.change-4588/71467)<1e-14);
  assert.equal((s.change*100).toFixed(2),"6.42");
  assert.equal(s.frequency,"annual");assert.equal(s.unit,"CNY/year");
  assert.equal(s.sourceUrl,"https://example.org/statistics");
  assert.equal(s.checkedAt,"2026-12-14");
  assert.equal(s.referenceOnly,true);assert.equal(s.intervalCovered,false);
  assert.match(s.intervalReason,/2025.*קודם לתקופת הבדיקה/);
  assert.equal(JSON.stringify(pkg),before);
});
test("Monthly comparisons use the same month a year earlier, not the preceding seasonal month",()=>{
  for(const id of ["tw","il"]){
    const s=describe(monthly(id),id);
    assert.equal(s.status,"ok");
    assert.equal(s.previousPeriod,"2025-09");assert.equal(s.latestPeriod,"2026-09");
    assert.ok(Math.abs(s.change+0.1)<1e-14);
    assert.notEqual(s.change,90/150-1);
    assert.equal(s.intervalCovered,false);
    assert.match(s.intervalReason,/אין נתוני עבודה שמכסים את סוף תקופת הבדיקה/);
  }
});
test("Quarterly comparisons preserve the quarter and retain provisional/estimated flags",()=>{
  const pkg=quarterly();
  pkg.series.de.rows[0].status="e";pkg.series.de.rows.at(-1).status="p";
  const s=describe(pkg,"de");
  assert.equal(s.status,"ok");
  assert.equal(s.previousPeriod,"2025-Q2");assert.equal(s.latestPeriod,"2026-Q2");
  assert.ok(Math.abs(s.change-0.1)<1e-14);
  assert.deepEqual(s.flags,{provisional:true,estimated:true,methodBreak:false});
});
test("A missing prior-year observation never falls back to an adjacent month",()=>{
  const pkg=monthly();pkg.series.tw.rows.shift();
  const s=describe(pkg,"tw");
  assert.equal(s.status,"limited");assert.equal(s.change,null);
  assert.equal(s.latestPeriod,"2026-09");assert.equal(s.previousPeriod,null);
  assert.match(s.reason,/אותה תקופה בשנה הקודמת/);
});
test("A missing intermediate period blocks comparison instead of concealing an incomplete source",()=>{
  const pkg=monthly();pkg.series.tw.rows.splice(5,1);
  const s=describe(pkg,"tw");
  assert.equal(s.status,"limited");assert.equal(s.change,null);
  assert.match(s.reason,/חסרות תקופות/);
});
test("A method break anywhere after the baseline blocks the percentage",()=>{
  for(const index of [1,2,4]){
    const pkg=quarterly();pkg.series.de.rows[index].status="b";
    const s=describe(pkg,"de");
    assert.equal(s.status,"limited");assert.equal(s.change,null);
    assert.equal(s.flags.methodBreak,true);assert.match(s.reason,/שינוי בשיטת המדידה/);
  }
  const pkg=quarterly();pkg.series.de.rows[0].status="b";
  assert.equal(describe(pkg,"de").status,"ok","a break before the comparison baseline does not mix methods");
});
test("Unavailable source retains no apparently valid comparison from cached rows",()=>{
  const pkg=annual();pkg.series.cn.status="unavailable";
  const s=describe(pkg);
  assert.equal(s.status,"unavailable");assert.equal(s.change,null);
  assert.equal(s.latestValue,null);assert.match(s.reason,/בדיקת מקור העבודה נכשלה/);
});
test("Missing/unsafe source links, mismatched units and changed metric kind fail closed",()=>{
  const mutate=[
    pkg=>delete pkg.series.cn.rows[0].source,
    pkg=>{pkg.series.cn.rows[1].source="javascript:alert(1)";},
    pkg=>{pkg.series.cn.rows[1].source="https://user:password@example.org/private";},
    pkg=>{pkg.series.cn.label="";},
    pkg=>{pkg.series.cn.unit="CNY/month";},
    pkg=>{pkg.series.cn.rows[1].unit="USD/year";},
    pkg=>{pkg.series.cn.kind="hourly";}
  ];
  for(const change of mutate){
    const pkg=annual();change(pkg);
    const s=describe(pkg);assert.equal(s.status,"unavailable");assert.equal(s.change,null);
  }
});
test("Labor validator rejects bad periods, ordering, numbers and malformed rows without throwing",()=>{
  const mutate=[
    pkg=>{pkg.version=2;},
    pkg=>{pkg.series.cn.rows[1].period="2025-Q1";},
    pkg=>{pkg.series.cn.rows[1].period="not-a-period";},
    pkg=>{pkg.series.cn.rows[1].period="2024";},
    pkg=>{pkg.series.cn.rows.reverse();},
    pkg=>{pkg.series.cn.rows[1].value=Infinity;},
    pkg=>{pkg.series.cn.rows[1].value=0;},
    pkg=>{pkg.series.cn.rows[1]=null;}
  ];
  for(const change of mutate){
    const pkg=annual();change(pkg);
    const s=describe(pkg);assert.equal(s.status,"unavailable");assert.equal(s.change,null);
  }
  assert.equal(describe(null).status,"unavailable");
  assert.equal(describe(annual(),"unknown").status,"unavailable");
});
test("Ongoing or future benchmark periods cannot be shown as a completed latest observation",()=>{
  const pkg=annual();pkg.series.cn.rows=[row("2025",76055),row("2026",80000)];
  const s=describe(pkg);assert.equal(s.status,"unavailable");assert.equal(s.change,null);
  assert.match(s.reason,/טרם הסתיימה/);
});
test("Even dates spanning full periods remain reference-only and do not invent a labor contribution",()=>{
  const s=Summary.describe(annual(),"cn","2024-01-01","2025-12-31");
  assert.equal(s.status,"ok");assert.equal(s.referenceOnly,true);assert.equal(s.intervalCovered,false);
  assert.equal(Object.hasOwn(s,"weight"),false);assert.equal(Object.hasOwn(s,"contribution"),false);
  assert.equal(Object.hasOwn(s,"currencyChange"),false);
});
