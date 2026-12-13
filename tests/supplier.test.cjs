"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const S=require("../app/supplier-math.js"),M=require("../app/months.js"),L=require("../app/labor.js");
const near=(x,y)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<1e-10,`${x} ≠ ${y}`);

// Artificial observations used exclusively in tests; no uploads or market data access.
function fixture(country="il",quote="USD",id="comex_hg_t"){
  const periods=country==="cn"?["2023","2024"]:country==="de"?["2024-Q1","2024-Q2"]:["2024-01","2024-02"];
  const m=periods.flatMap(L.keys);
  const days=[...m.flatMap(month=>[month+"-02",month+"-03"]),M.shift(m.at(-1),1)+"-02"];
  const table=(a,b)=>({d:[...days],v:days.map(t=>t.slice(0,7)<L.keys(periods[1])[0]?a:b),src:days.map(()=>"fixture")});
  const data={[id]:table(100,110),cny_usd:table(.125,.1),twd_usd:table(.025,.025)};
  const rates={CNY:data.cny_usd,TWD:data.twd_usd,ILS:table(.25,.2),EUR:table(1,1.1)};
  const fx={};
  for(const code of ["ILS","EUR"])fx[code]=m.map((period,i)=>({period,value:rates[code].v[2*i],days:2}));
  const pkg={version:1,fx,fx_status:"ok",series:{[country]:{status:"ok",
    kind:({cn:"manufacturing",tw:"unit_cost",il:"monthly_wage",de:"hourly"})[country],
    rows:periods.map((period,i)=>({period,value:100+20*i}))}}};
  const months=M.build(data,days.at(-1));
  return {pkg,country,quote,id,from:periods[0],to:periods[1],data,rates,months};
}

test("Country determines the published monthly, quarterly or annual periods",()=>{
  for(const country of ["cn","tw","il","de"]){
    const f=fixture(country);
    assert.deepEqual(S.periods(f.pkg,country),[f.from,f.to]);
    assert.deepEqual(S.compare(f).points.map(r=>r.date),[f.from,f.to]);
    f.pkg.series[country].status="unavailable";
    assert.deepEqual(S.periods(f.pkg,country),[]);
    assert.ok(S.compare(f).error);
  }
  assert.deepEqual(S.periods(null,"il"),[]);
});
test("Dollar prices and local labor use distinct conversions",()=>{
  // USD copper 100→110. ILS 400→550. Wages 100→120 ILS become 25→24 USD.
  const {changes:x}=S.compare(fixture());
  near(x.material,.1);near(x.localCost,.375);near(x.fx,-.2);
  near(x.localLabor,.2);near(x.labor,-.04);
});
test("Daily crosses use neither monthly ratio shortcuts nor double FX",()=>{
  const f=fixture("il","EUR");
  f.rates.EUR.v.splice(0,2,.5,1.5); // the first month still has a mean of 1
  const r=S.compare(f);
  near(r.start.fx,(.25/.5+.25/1.5)/2);
  near(r.start.material,(100/.5+100/1.5)/2);
  near(r.end.material,100);
  near(r.changes.localCost,.375);
  near(r.end.labor,120*.2/1.1);
});
test("PP in China retains its quoted yuan price and applies FX to material once",()=>{
  const r=S.compare(fixture("cn","USD","dce_pp"));
  near(r.changes.localCost,.1);near(r.start.material,12.5);near(r.end.material,11);
  near(r.changes.labor,-.04);
});
test("No conclusions over methodology breaks, missing periods or missing FX",()=>{
  const f=fixture("de");
  f.pkg.series.de.rows[1].status="b";
  assert.match(S.compare(f).error,/שיטת/);
  f.pkg.series.de.rows[1].status="p";
  assert.ok(S.compare(f).warnings.some(x=>x.includes("זמניים")));
  f.pkg.series.de.rows[1].period=f.to="2024-Q3";
  assert.ok(S.compare(f).error);
  const a=fixture();
  a.pkg.fx.ILS[0].days=3;
  assert.ok(S.compare(a).error);
  assert.ok(S.compare({...fixture(),rates:{}}).error);
  assert.ok(S.compare({...fixture(),from:"2024-02"}).error);
  assert.ok(S.compare({...fixture(),id:"jtgroup"}).error);
});
test("Carry is marked for market dates, never forward or older than one week",()=>{
  const f=fixture();
  f.data[f.id].d[1]="2024-01-05";
  assert.equal(S.compare(f).carries,1);
  assert.ok(S.compare(f).warnings.some(x=>x.includes("האחרון")));
  f.data[f.id].d[1]="2024-01-11";
  assert.ok(S.compare(f).error);
  f.data[f.id].d[0]="2024-01-01";
  f.data[f.id].d[1]="2024-01-03";
  assert.ok(S.compare(f).error);
});
test("Labor enabled with supplier claim and two weights computes percentage-point gap",()=>{
  // 50% × 10% + 20% × (−4%) = 4.2%, so a 7% demand leaves a 2.8 pp gap.
  const result=S.weighted({material:.10,labor:-.04,materialWeight:"50",laborWeight:"20",demand:"7"});
  near(result.total,.042);near(result.gap,.028);near(result.fixed,.3);
  near(result.materialPart,.05);near(result.laborPart,-.008);
  const none=S.weighted({material:.10,labor:.2,materialWeight:"50",laborWeight:"20",demand:""});
  near(none.total,.09);assert.equal(none.gap,null);
});
test("No labor means no retained wage weight, and an explicit zero demand remains valid",()=>{
  const r=S.weighted({material:-.2,laborWeight:"90",materialWeight:"62.5",demand:"0"});
  near(r.total,-.125);near(r.gap,.125);near(r.fixed,.375);near(r.laborPart,0);
  assert.equal(S.weighted({material:.4,materialWeight:"25",demand:"10"}).gap,0);
});
test("Bad inputs do not produce outcomes or assume weights",()=>{
  const f={material:.1,labor:.2,materialWeight:"65",laborWeight:"15",demand:"3.5"};
  for(const x of [{materialWeight:""},{laborWeight:""},{laborWeight:"40"},{laborWeight:"0"},
    {materialWeight:"-1"},{demand:"-0.1"},{demand:"4%"},{demand:"Infinity"},
    {material:-1},{labor:NaN},{materialWeight:"0x20"},{laborWeight:null}]){
    const out=S.weighted({...f,...x});assert.ok(out.error);assert.equal(out.total,undefined);
  }
});
