"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const Combined=require("../app/combined-price.js"),Compare=require("../app/compare.js"),Months=require("../app/months.js");
const cu="lme_cu_close",ref="lme_cu_3m",fx="cny_usd",tw="twd_usd",ton="comex_hg_t",pp="dce_pp";
const from="2025-01-02",to="2025-01-06";
const s=(values,days=[from,to],source="Synthetic fixture")=>({d:days.slice(),v:values.slice(),src:days.map(()=>source),collected_at:"2025-01-07T08:00:00Z"});
const byId={[cu]:{ccy:"USD"},[ref]:{ccy:"USD"},[ton]:{ccy:"USD"},[pp]:{ccy:"CNY"},[fx]:{ccy:"FX"},[tw]:{ccy:"FX"}};
const near=(a,b)=>assert.ok(Math.abs(a-b)<Math.max(1,Math.abs(b))*1e-12,`${a} != ${b}`);
function daily(ids,data,a=from,b=to,extra={}){
  const selection=ids.map(id=>id===cu?ref:id==="comex_hg"?ton:id);
  return Combined.calculate({ids,from:a,to:b,data,byId,aligned:Compare.daily(selection,a,b,data),...extra});
}
function fixture(){return {[cu]:s([10000,11000]),[fx]:s([.1,.125]),[tw]:s([.025,.05]),[pp]:s([2000,3000]),[ton]:s([10000,11000])};}

test("USD per tonne is divided by USD per CNY; percentage changes are not added",()=>{
  const result=daily([ref,fx],fixture());
  assert.equal(result.ok,true);assert.equal(result.currency,"CNY");
  near(result.start.value,100000);near(result.end.value,88000);near(result.delta,-12000);near(result.change,-.12);
  assert.notEqual(result.change,.1+.25);
});
test("tonne/kg toggles money units once, preserves the exact percentage and original result",()=>{
  const result=daily([cu,fx],fixture()),kg=Combined.asUnit(result,"kg"),t=Combined.asUnit(result,"ton");
  near(kg.start,100);near(kg.end,88);near(kg.delta,-12);
  assert.equal(kg.change,result.change);near(t.delta,-12000);near(result.start.value,100000);
  assert.equal(Combined.asUnit(result,"lb"),null);
});
test("weaker local currency raises local material cost through division",()=>{
  const data=fixture();data[fx]=s([.1,.08]);
  const result=daily([cu,fx],data);
  assert.equal(result.ok,true);near(result.end.value,137500);near(result.change,.375);
});
test("CNY-priced PP stays in CNY when CNY is selected and is never converted twice",()=>{
  const data=fixture();data[fx]=s([.1,.2]);
  const result=daily([pp,fx],data);
  assert.equal(result.ok,true);assert.equal(result.sameCurrency,true);
  near(result.start.value,2000);near(result.end.value,3000);near(result.change,.5);
  assert.deepEqual(result.sources.map(x=>x.id),[pp]);
});
test("CNY material converted to TWD needs both actual exchange-rate series",()=>{
  const data=fixture(),result=daily([pp,tw],data);
  assert.equal(result.ok,true);near(result.start.value,8000);near(result.end.value,7500);near(result.change,-.0625);
  delete data[fx];assert.equal(daily([pp,tw],data).code,"missing");
});
test("a single material uses native currency and raw COMEX selections use the existing tonne series",()=>{
  const data=fixture();data.comex_hg=s([5,6]);
  const native=daily([cu],data),comex=daily(["comex_hg"],data);
  assert.equal(native.currency,"USD");near(native.start.value,10000);near(native.delta,1000);
  near(comex.start.value,10000);assert.equal(comex.materialId,ton);
  assert.equal(daily([cu],data,from,to,{metadata:{[cu]:{unit:"USD/lb"}}}).code,"unit");
});
test("stocks, multiple materials and FX-only selections have no manufactured combined result",()=>{
  for(const ids of [[fx],[fx,tw],[cu,pp],[cu,"jtgroup"],["jtgroup"],[]])
    assert.equal(Combined.calculate({ids,data:fixture(),byId,from,to}).code,"selection");
});
test("stale endpoints and gaps in aligned constituent dates block the combined result",()=>{
  const data={[cu]:s([10000,11000],[from,"2025-01-20"]),[fx]:s([.1,.11,.12,.125],[from,"2025-01-09","2025-01-10","2025-01-20"])};
  assert.equal(daily([cu,fx],data,from,"2025-01-20").code,"coverage");
  assert.equal(daily([cu,fx],fixture(),from,"2025-01-20").code,"coverage");
});
test("future observations are never used for an earlier selected endpoint",()=>{
  const data=fixture();
  data[cu]=s([10000,11000,999999],[from,to,"2025-01-07"]);
  data[fx]=s([.1,.125,99],[from,to,"2025-01-07"]);
  const result=daily([cu,fx],data);
  assert.equal(result.ok,true);near(result.end.value,88000);
  assert.equal(result.end.used[cu].day,to);
});
function monthlyData(){
  const days=["2025-01-02","2025-01-03","2025-02-03","2025-02-04","2025-03-03"];
  return {[cu]:s([100,300,200,400,500],days),[ref]:s([100,300,200,400,500],days),[fx]:s([.1,.2,.1,.2,.3],days,"FRED fixture")};
}
function monthly(data,extra={}){
  return Combined.calculate({ids:[cu,fx],from:"2025-01",to:"2025-02",data,byId,monthly:true,
    months:Months.build(data,"2025-03-05 10:00 UTC"),...extra});
}
test("monthly cost averages exact-day converted prices, never ratios of monthly means",()=>{
  const result=monthly(monthlyData());assert.equal(result.ok,true);
  near(result.start.value,(100/.1+300/.2)/2);near(result.start.value,1250);
  assert.notEqual(result.start.value,((100+300)/2)/((.1+.2)/2));
  near(result.end.value,2000);near(result.delta,750);near(result.change,.6);
  assert.equal(result.start.count,2);
});
test("a missing same-day FX observation blocks monthly output even when each own month is complete",()=>{
  const data=monthlyData();data[fx].d[1]="2025-01-06";
  assert.equal(Months.build(data,"2025-03-05 10:00 UTC").buckets(fx).get("2025-01").ok,true);
  const result=monthly(data);assert.equal(result.code,"unmatched_day");assert.equal(result.issueDate,"2025-01-03");
});
test("incomplete or current months are not used for a combined monthly comparison",()=>{
  const data=monthlyData(),months=Months.build(data,"2025-03-05 10:00 UTC");
  months.buckets(fx).get("2025-01").ok=false;
  assert.equal(monthly(data,{months}).code,"monthly_coverage");
  assert.equal(monthly(data,{to:"2025-03"}).code,"monthly_coverage");
});
test("combined check time is the oldest actual input; an unknown check stays unknown",()=>{
  const data=fixture();data[fx].collected_at="2025-01-07T07:00:00Z";
  assert.equal(daily([cu,fx],data).collected_at,"2025-01-07T07:00:00.000Z");
  delete data[cu].collected_at;assert.equal(daily([cu,fx],data).collected_at,undefined);
});
