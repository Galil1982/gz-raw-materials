"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const L=require("../app/labor.js");

// Synthetic fixtures. All FX inputs are USD per local unit, all changes are fractions.
function near(actual,expected) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual-expected)<1e-11,
    String(actual)+" differs from "+String(expected));
}
const month=(mean,count=1)=>({ok:true,mean,count});
const quote=(period,value,days=1)=>({period,value,days});
const packageFor=(id,periods,kind="manufacturing",status="ok")=>({
  version:1,series:{[id]:{status,kind,rows:periods.map((period,i)=>({period,value:100+i}))}}
});

test("calendar keys are exact for Chinese years, European quarters and Taiwanese or Israeli months",()=>{
  assert.equal(L.keys("2019").length,12);
  assert.deepEqual(L.keys("2024").slice(-3),["2024-10","2024-11","2024-12"]);
  assert.deepEqual(L.keys("2024-Q1"),["2024-01","2024-02","2024-03"]);
  assert.deepEqual(L.keys("2025-Q4"),["2025-10","2025-11","2025-12"]);
  assert.deepEqual(L.keys("2024-02"),["2024-02"]);
  for(const v of ["2018","2019-00","2026-Q5","2025-Q0","2025-13","2024-01-01",""])
    assert.deepEqual(L.keys(v),[]);
});

test("aggregate prices by observed days, not an unweighted average of monthly means",()=>{
  const rows={
    "2024-01":month(100,20),"2024-02":month(120,10),
    "2024-03":{...month(130,20),last:"2024-03-28",stop:49}
  };
  // 2,000 + 1,200 + 2,600 divided by 50 = 116.
  const out=L.aggregate("2024-Q1",m=>rows[m]);
  near(out.mean,116);
  assert.equal(out.count,50);
  assert.equal(out.months,3);
  assert.equal(out.last,"2024-03-28");
  assert.equal(out.stop,49);
  assert.equal(L.aggregate("2024",m=>rows[m]),null);
  for(const invalid of [null,{...month(150),ok:false},month(0),month(Infinity),month(1,0),month(1,1.5)]) {
    rows["2024-02"]=invalid;
    assert.equal(L.aggregate("2024-Q1",m=>rows[m]),null);
  }
});

test("series requires matching frequency, successful source, ordered distinct observations and positive levels",()=>{
  for(const cn of Object.keys(L.areas)){
    const pkg=packageFor(cn,["2023","2024"],["cn","zj"].includes(cn)?"manufacturing":"all_private");
    assert.equal(L.series(pkg,cn).rows.length,2);
    assert.equal(L.series(packageFor(cn,["2023-01","2023-02"]),cn),null);
  }
  for(const [id,periods,kind] of [["tw",["2023-12","2024-01"],"unit_cost"],
      ["il",["2023-12","2024-01"],"monthly_wage"],["de",["2023-Q4","2024-Q1"],"hourly_cost"]]){
    const pkg=packageFor(id,periods,kind);
    assert.equal(L.series(pkg,id).rows.length,2);
    assert.equal(L.series({...pkg,version:2},id),null);
    assert.equal(L.series(packageFor(id,periods,kind,"unavailable"),id),null);
    for(const invalid of [[periods[0]],[periods[0],periods[0]],periods.slice().reverse(),["2023","2024"]])
      assert.equal(L.series(packageFor(id,invalid,kind),id),null);
    for(const value of [null,0,-1,NaN,"100"]){
      const bad=packageFor(id,periods,kind);
      bad.series[id].rows[1].value=value;
      assert.equal(L.series(bad,id),null);
    }
  }
  assert.equal(L.series(packageFor("tw",["2024-01","2024-02"],"monthly_wage"),"tw"),null);
  assert.equal(L.series(packageFor("il",["2024-01","2024-02"],"unit_cost"),"il"),null);
  assert.equal(L.series(null,"eu"),null);
});

test("China uses the daily inverted CNY series once for all areas, and requires all twelve months",()=>{
  const rows=new Map(L.keys("2025").map(m=>[m,month(.15,20)]));
  rows.set("2025-12",month(.13,10));
  const months={buckets:id=>{assert.equal(id,"cny_usd");return rows;}};
  const fx=L.rate("cn","2025",{},months);
  // 220 observations at .15 and 10 at .13 = 34.30 / 230.
  near(fx.mean,34.30/230);
  assert.equal(fx.count,230);
  rows.delete("2025-06");
  assert.equal(L.rate("cn","2025",{},months),null);
});

test("a weaker local currency offsets higher nominal labor cost, without a second currency contribution",()=>{
  const rows=new Map([["2025-05",month(.032)],["2025-06",month(.03)]]);
  const months={buckets:id=>{assert.equal(id,"twd_usd");return rows;}};
  const start=L.rate("tw","2025-05",{},months);
  const end=L.rate("tw","2025-06",{},months);
  // TWD cost per item rises from 15 to 16 while USD value stays at 0.48.
  const x=L.estimate({ratio:16/15,fx:end.mean/start.mean,unit:true,weight:.25});
  near(x.usd,0);
  near(x.total,0);
  assert.equal(x.claimGap,null);
  assert.equal(x.scenario,null);
  assert.equal(x.threshold,null);
});

test("Taiwan unit-cost measure already includes productivity, preventing a second division",()=>{
  const args={ratio:1.08,fx:.95,unit:true,weight:.25,others:-.01,demand:.005,claim:.12};
  assert.equal(L.estimate({...args,productivity:.04}),null);
  const x=L.estimate(args);
  near(x.local,.08);
  near(x.usd,.026);
  near(x.contribution,.0065);
  near(x.total,-.0035);
  near(x.claimGap,.04);
  near(x.scenario,.006);
  near(x.threshold,11/95);
});

test("Israel converts ILS to USD in the correct direction, and never substitutes a nearby FX month",()=>{
  const data={ILS:[quote("2025-01",.25,20),quote("2025-02",.26,18)]};
  const a=L.rate("il","2025-01",data);
  const b=L.rate("il","2025-02",data);
  assert.equal(L.rate("il","2025-03",data),null);
  // 100 ILS to 105 ILS is 25 to 27.30 USD (+9.2%), one fifth contributes +1.84 points.
  const x=L.estimate({ratio:1.05,fx:b.mean/a.mean,weight:.2,claim:.08});
  near(x.usd,.092);
  near(x.contribution,.0184);
  near(x.claimGap,.03);
  near(x.scenario,.02464);
});

test("European quarter requires every monthly FX observation, EU has no single currency and EA20 uses EUR",()=>{
  for(const [code,currency] of Object.entries({de:"EUR",ea20:"EUR",it:"EUR",gr:"EUR",pl:"PLN",ro:"RON",
    cz:"CZK",hu:"HUF",se:"SEK",dk:"DKK",cn:"CNY",tw:"TWD",il:"ILS"}))
    assert.equal(L.currency(code),currency);
  const data={EUR:[quote("2024-01",1.1,10),quote("2024-02",1.2,20),quote("2024-03",1,20)],
    PLN:[quote("2024-01",.25),quote("2024-03",.24)]};
  // 11 + 24 + 20 = 55 over 50 dates.
  near(L.rate("de","2024-Q1",data).mean,1.10);
  near(L.rate("ea20","2024-Q1",data).mean,1.10);
  assert.equal(L.rate("eu","2024-Q1",data),null);
  assert.equal(L.rate("pl","2024-Q1",data),null);
  assert.equal(L.rate("unknown","2024-Q1",data),null);
});

test("Croatia and Bulgaria use a constant euro-equivalent at redenomination without mixing raw units",()=>{
  for(const [country,oldCode,year,factor] of [["hr","HRK",2023,7.53450],["bg","BGN",2026,1.95583]]){
    const oldPeriod=(year-1)+"-Q4",newPeriod=year+"-Q1";
    const data={
      [oldCode]:L.keys(oldPeriod).map(m=>quote(m,1.08/factor,20)),
      EUR:L.keys(newPeriod).map(m=>quote(m,1.08,20))
    };
    near(L.rate(country,oldPeriod,data).mean,1.08);
    near(L.rate(country,newPeriod,data).mean,1.08);
    delete data[oldCode];
    assert.equal(L.rate(country,oldPeriod,data),null);
  }
});

test("inverse labor increase to explain 5% request at 20% labor share is 25% with no other changes",()=>{
  const x=L.estimate({ratio:1.064,fx:1,weight:.20,demand:.05,claim:.10});
  near(x.threshold,.25);
  near(x.contribution,.0128);
  near(x.claimGap,.036);
  near(x.scenario,.02);
});

test("European hourly index, productivity, exchange rate and other costs combine multiplicatively",()=>{
  // Wage 100 to 120, productivity 100 to 108, USD conversion 1 to .9.
  // Unit cost 120 × .9 / 108 is unchanged. Other costs contribute one percentage point.
  const args={ratio:1.2,fx:.9,productivity:.08,weight:.2,others:.01,demand:.05,claim:.32};
  const x=L.estimate(args);
  near(x.local,1/9);
  near(x.usd,0);
  near(x.total,.01);
  near(x.threshold,.44);
  near(x.claimGap,.12);
  near(x.scenario,.03);
  near(L.estimate({...args,ratio:1+x.threshold}).total,.05);
});

test("declining materials and rising wages yield the signed net effect with the balance held fixed",()=>{
  // 50% brass at -8%, 5% energy at +4%, 20% labor at +6.4%.
  const x=L.estimate({ratio:1.064,fx:1,weight:.20,others:-.038,demand:.05});
  near(x.total,-.0252);
  near(x.threshold,.44);
});

test("invalid labor inputs must not produce conclusions",()=>{
  const args={ratio:1,fx:1,weight:.2};
  for(const invalid of [{weight:0},{weight:1.01},{weight:-.01},{fx:0},{fx:Infinity},
    {ratio:0},{ratio:-1},{productivity:-1},{claim:-1},{claim:NaN},{demand:Infinity},
    {others:NaN},{weight:"20"},{ratio:Number.MAX_VALUE,fx:2}])
    assert.equal(L.estimate({...args,...invalid}),null,JSON.stringify(invalid));
});
