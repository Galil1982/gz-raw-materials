"use strict";

// Every value and date in this file is a synthetic arithmetic test fixture.
// The fixtures do not describe a real supplier, quote or market observation.
const test=require("node:test");
const assert=require("node:assert/strict");
const R=require("../app/repeat-math.js");
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-12,`${actual} != ${expected}`);
const defaults=()=>({
  basis:"last_agreed",previousPercent:4,requestedPercent:5,
  previousDate:"2024-03-15",from:"2024-03-15",to:"2024-09-30",resetConfirmed:true,
  estimate:{from:"2024-03-15",to:"2024-09-30",change:.06,coverageComplete:true,weightsComplete:true}
});
const noConclusion=(r,code)=>{
  assert.equal(r.code,code);
  assert.equal(typeof r.error,"string");
  assert.ok(r.error.length>0);
  assert.equal(r.additionalChange,undefined);
  assert.equal(r.gap,undefined);
  assert.equal(r.status,undefined);
};

test("synthetic successive increases multiply the prices",()=>{
  // 100 * 1.03 * 1.05 = 108.15, so the combined increase is 8.15%.
  const r=R.pricePath({previousPercent:3,requestedPercent:5});
  near(r.previousChange,.03);
  near(r.requestedChange,.05);
  near(r.cumulativeChange,.0815);
  near(r.base100.current,103);
  near(r.base100.proposed,108.15);
  assert.equal(r.prices,null);
});

test("current unit price is already after the accepted increase",()=>{
  // Current 104 after 4% means original 100. A new 5% means 109.20.
  const r=R.pricePath({previousPercent:4,requestedPercent:5,currentPrice:104});
  near(r.prices.original,100);
  near(r.prices.current,104);
  near(r.prices.proposed,109.2);
  near(r.cumulativeChange,.092);
});

test("missing new request remains distinct from an explicit zero",()=>{
  for(const absent of [undefined,null,"","  "]){
    const p=R.pricePath({previousPercent:4,requestedPercent:absent,currentPrice:104});
    assert.equal(p.requestedChange,null);
    assert.equal(p.cumulativeChange,null);
    assert.equal(p.prices.proposed,null);
    const r=R.assess({...defaults(),requestedPercent:absent});
    near(r.additionalChange,.06);
    assert.equal(r.gap,null);
    assert.equal(r.status,null);
  }
  const r=R.assess({...defaults(),requestedPercent:0});
  near(r.path.cumulativeChange,.04);
  near(r.gap,-.06);
  assert.equal(r.status,"below");
});

test("an explicitly reset baseline does not deduct the prior grant again",()=>{
  // A 6% cost increase since the agreed baseline remains 6%, despite prior 4%.
  const r=R.assess(defaults());
  near(r.additionalChange,.06);
  near(r.gap,-.01);
  near(r.path.cumulativeChange,.092);
  assert.equal(r.status,"below");
  const more=R.assess({...defaults(),previousPercent:25});
  near(more.additionalChange,r.additionalChange);
  near(more.gap,r.gap);
});

test("a date alone cannot confirm a new settled baseline",()=>{
  for(const resetConfirmed of [undefined,false,null,"true",1])
    noConclusion(R.assess({...defaults(),resetConfirmed}),"baseline_confirmation");
  noConclusion(R.assess({...defaults(),from:"2024-03-16"}),"baseline_confirmation");
});

test("original baseline uses a ratio residual rather than subtracting percentages",()=>{
  // Original cost 110 vs original price 100, accepted price 104.
  // Required residual 110 / 104 - 1 = 5.76923076923077%, not 6%.
  const p=defaults();
  p.basis="original";p.from="2023-01-03";p.resetConfirmed=false;
  p.estimate={...p.estimate,from:p.from,change:.10};
  const r=R.assess(p);
  near(r.additionalChange,6/104);
  near((1+r.additionalChange)*1.04,1.10);
  near(r.gap,.05-6/104);
  assert.equal(r.status,"below");
});

test("cost declines and overcompensation stay negative",()=>{
  const p=defaults();
  p.estimate.change=-.08;
  const r=R.assess(p);
  near(r.additionalChange,-.08);
  near(r.gap,.13);
  assert.equal(r.status,"above");
  p.basis="original";p.from="2023-01-03";
  p.estimate={...p.estimate,from:p.from,change:.02};
  const old=R.assess(p);
  // 102 / 104 - 1 = -1.923076923076923%.
  near(old.additionalChange,-2/104);
  assert.ok(old.additionalChange<0);
});

test("equal cost model and ask compare without a fabricated tolerance",()=>{
  const p=defaults();p.requestedPercent=6;
  const equal=R.assess(p);
  assert.equal(equal.gap,0);assert.equal(equal.status,"equal");
  p.requestedPercent=6.001;
  assert.equal(R.assess(p).status,"above");
  p.requestedPercent=5.999;
  assert.equal(R.assess(p).status,"below");
});

test("no market conclusion without coverage or complete weights",()=>{
  for(const missing of [undefined,null,{},false])
    noConclusion(R.assess({...defaults(),estimate:missing}),"coverage");
  for(const coverageComplete of [undefined,false,"true",1]){
    const p=defaults();p.estimate.coverageComplete=coverageComplete;
    const r=R.assess(p);noConclusion(r,"coverage");
    near(r.path.cumulativeChange,.092); // Standalone price arithmetic is still available.
  }
  for(const weightsComplete of [undefined,false,"true",1]){
    const p=defaults();p.estimate.weightsComplete=weightsComplete;
    noConclusion(R.assess(p),"weights");
  }
  const p=defaults();p.estimate.error="missing source";
  noConclusion(R.assess(p),"coverage");
});

test("an otherwise valid estimate for another period is rejected",()=>{
  for(const key of ["from","to"]){
    const p=defaults();p.estimate[key]="2024-02-01";
    noConclusion(R.assess(p),"estimate_period");
  }
});

test("invalid dates, chronology and baseline selection cannot produce a result",()=>{
  for(const date of ["2024-02-30","2023-02-29","2024-13-01","2018-12-31","15.03.2024","2024-3-15","",null]){
    assert.equal(R.validDay(date),false);
    noConclusion(R.assess({...defaults(),previousDate:date}),"dates");
  }
  assert.equal(R.validDay("2024-02-29"),true);
  assert.equal(R.validDay("2019-01-01"),true);
  noConclusion(R.assess({...defaults(),to:"2024-03-15"}),"dates");
  noConclusion(R.assess({...defaults(),to:"2024-02-01"}),"dates");
  noConclusion(R.assess({...defaults(),previousDate:"2024-10-01"}),"dates");
  noConclusion(R.assess({...defaults(),basis:"unknown"}),"basis");
  noConclusion(R.assess({...defaults(),basis:"original"}),"original_date");
});

test("invalid percentages, prices and cost factors are rejected",()=>{
  for(const n of [null,undefined,"",true,[],{},NaN,Infinity,-Infinity,-100,-101,"3%","1/2","0x10","1e3","--4"])
    noConclusion(R.pricePath({previousPercent:n,requestedPercent:5}),"previous_percent");
  for(const n of [true,[],{},NaN,Infinity,-Infinity,-100,-101,"5%","4,5,6"])
    noConclusion(R.pricePath({previousPercent:4,requestedPercent:n}),"requested_percent");
  for(const n of [0,-1,NaN,Infinity,{},true,"$104"])
    noConclusion(R.pricePath({previousPercent:4,requestedPercent:5,currentPrice:n}),"current_price");
  for(const change of [null,undefined,".06",NaN,Infinity,-Infinity,-1,-2]){
    const p=defaults();p.estimate.change=change;
    noConclusion(R.assess(p),"cost_change");
  }
  noConclusion(R.pricePath({previousPercent:1e308,requestedPercent:1e308}),"price_range");
});

test("decimal input and reductions retain valid positive price factors",()=>{
  const r=R.pricePath({previousPercent:" 4,5 ",requestedPercent:"-2.5",currentPrice:"104,50"});
  near(r.prices.original,100);
  near(r.prices.proposed,101.8875);
  near(r.cumulativeChange,.018875);
  assert.ok(r.previousFactor>0&&r.requestedFactor>0);
});

test("the module does not mutate the caller's data",()=>{
  const p=defaults();Object.freeze(p.estimate);Object.freeze(p);
  const before=JSON.stringify(p);
  assert.equal(R.assess(p).status,"below");
  assert.equal(JSON.stringify(p),before);
});
