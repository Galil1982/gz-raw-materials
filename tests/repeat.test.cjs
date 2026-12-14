"use strict";

// Every value and date in this file is a synthetic arithmetic test fixture.
// The fixtures do not describe a real supplier, quote or market observation.
const test=require("node:test");
const assert=require("node:assert/strict");
const R=require("../app/repeat-math.js");
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-12,String(actual)+" != "+String(expected));
const defaults=()=>({
  requestedPercent:5,
  previousDate:"2024-03-15",from:"2024-03-15",to:"2024-09-30",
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

test("the new request applies only to the actual current price",()=>{
  const r=R.pricePath({requestedPercent:5,currentPrice:100,previousPercent:3});
  assert.deepEqual(r,{requestedChange:.05,requestedFactor:1.05,prices:{current:100,proposed:105}});
  const after=R.pricePath({requestedPercent:5,currentPrice:104});
  near(after.prices.proposed,109.2);
  assert.deepEqual(Object.keys(after.prices).sort(),["current","proposed"]);
  for(const retired of ["previousChange","previousFactor","combinedFactor","cumulativeChange","base100"])
    assert.equal(retired in r,false);
});

test("no current price means no invented price or historical reconstruction",()=>{
  for(const currentPrice of [undefined,null,"","  "]){
    const r=R.pricePath({requestedPercent:5,currentPrice});
    assert.deepEqual(r,{requestedChange:.05,requestedFactor:1.05,prices:null});
  }
});

test("prior percentage is optional history and cannot affect any calculated result",()=>{
  const price={requestedPercent:5,currentPrice:100};
  const p={...defaults(),currentPrice:100};
  const expectedPrice=R.pricePath(price),expectedAssessment=R.assess(p);
  for(const previousPercent of [3,17,0,undefined,null,"","bad history",NaN,Infinity,-100,{},true]){
    assert.deepEqual(R.pricePath({...price,previousPercent}),expectedPrice);
    assert.deepEqual(R.assess({...p,previousPercent}),expectedAssessment);
  }
  // Even reading the retired field would fail, independently of its value.
  Object.defineProperty(p,"previousPercent",{get(){throw new Error("Historical percentage was read");}});
  assert.deepEqual(R.assess(p),expectedAssessment);
});

test("retired basis and confirmation fields do not alter the model or require approval",()=>{
  const expected=R.assess(defaults());
  for(const basis of [undefined,"last_agreed","original","unknown",null]){
    for(const resetConfirmed of [undefined,false,true]){
      const r=R.assess({...defaults(),basis,resetConfirmed,originalDate:"2023-01-03",previousPercent:25});
      assert.deepEqual(r,expected);
      assert.equal("basis" in r,false);
    }
  }
});

test("retired original basis cannot move the start away from the previous increase date",()=>{
  for(const from of ["2023-01-03","2024-03-16"]){
    const p={...defaults(),basis:"original",originalDate:from,from,resetConfirmed:true};
    p.estimate={...p.estimate,from};
    noConclusion(R.assess(p),"baseline_date");
  }
});

test("missing new request remains distinct from an explicit zero",()=>{
  for(const absent of [undefined,null,"","  "]){
    const p=R.pricePath({requestedPercent:absent,currentPrice:104});
    assert.equal(p.requestedChange,null);
    assert.equal(p.requestedFactor,null);
    assert.deepEqual(p.prices,{current:104,proposed:null});
    const r=R.assess({...defaults(),requestedPercent:absent});
    assert.equal(r.additionalChange,.06);
    assert.equal(r.gap,null);
    assert.equal(r.status,null);
  }
  const p=R.pricePath({requestedPercent:0,currentPrice:104});
  assert.deepEqual(p.prices,{current:104,proposed:104});
  const r=R.assess({...defaults(),requestedPercent:0});
  assert.equal(r.path.requestedChange,0);
  assert.equal(r.gap,-.06);
  assert.equal(r.status,"below");
});

test("the supplied cost change is compared directly without prior-rise arithmetic",()=>{
  const r=R.assess(defaults());
  assert.equal(r.costChange,.06);
  assert.equal(r.additionalChange,.06);
  near(r.gap,-.01);
  assert.equal(r.status,"below");
  assert.equal(r.previousDate,r.from);
});

test("decline, flat, smaller, equal and larger model changes keep their actual signs",()=>{
  for(const [change,gap,status] of [[-.10,.15,"above"],[0,.05,"above"],[.03,.02,"above"],[.05,0,"equal"],[.10,-.05,"below"]]){
    const p=defaults();p.estimate.change=change;
    const r=R.assess(p);
    assert.equal(r.additionalChange,change);
    near(r.gap,gap);
    assert.equal(r.status,status);
  }
});

test("a known-weight partial model is retained without implying other costs changed",()=>{
  // Caller supplies a 60% anchor-date cost weight, with remaining costs fixed.
  // Material +10% means this partial model +6%; a 5% request is 1 point below.
  const p=defaults();p.estimate.change=.60*.10;
  const r=R.assess(p);
  near(r.additionalChange,.06);
  near(r.gap,-.01);
  assert.equal(r.status,"below");
  // A material decline stays negative; it is never floored at zero.
  p.estimate.change=.60*-.10;
  const down=R.assess(p);
  near(down.additionalChange,-.06);
  near(down.gap,.11);
  assert.equal(down.status,"above");
});

test("comparison does not hide nonzero gaps with an invented tolerance",()=>{
  const p=defaults();p.requestedPercent=6;
  assert.equal(R.assess(p).gap,0);
  assert.equal(R.assess(p).status,"equal");
  for(const [requestedPercent,status] of [[6.00000000001,"above"],[5.99999999999,"below"]]){
    const r=R.assess({...p,requestedPercent});
    assert.ok(Math.abs(r.gap)>0&&Math.abs(r.gap)<1e-12);
    assert.equal(r.status,status);
  }
  p.estimate.change=1e-13;
  assert.equal(R.assess(p).additionalChange,1e-13);
});

test("no model conclusion without verified coverage and complete weights",()=>{
  for(const missing of [undefined,null,{},false])
    noConclusion(R.assess({...defaults(),estimate:missing}),"coverage");
  for(const coverageComplete of [undefined,false,"true",1]){
    const p=defaults();p.estimate.coverageComplete=coverageComplete;
    const r=R.assess(p);noConclusion(r,"coverage");
    assert.equal(r.path.requestedChange,.05);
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

test("invalid dates and chronology cannot produce a conclusion",()=>{
  for(const date of ["2024-02-30","2023-02-29","2024-13-01","2018-12-31","15.03.2024","2024-3-15","",null]){
    assert.equal(R.validDay(date),false);
    for(const key of ["previousDate","from","to"])
      noConclusion(R.assess({...defaults(),[key]:date}),"dates");
  }
  assert.equal(R.validDay("2024-02-29"),true);
  assert.equal(R.validDay("2019-01-01"),true);
  noConclusion(R.assess({...defaults(),to:"2024-03-15"}),"dates");
  noConclusion(R.assess({...defaults(),to:"2024-02-01"}),"dates");
  noConclusion(R.assess({...defaults(),previousDate:"2024-10-01"}),"dates");
});

test("invalid new increases, prices and cost factors are rejected",()=>{
  for(const n of [true,[],{},NaN,Infinity,-Infinity,-.01,-100,"3%","1/2","0x10","1e3","--4","4,5,6"])
    noConclusion(R.pricePath({requestedPercent:n}),"requested_percent");
  for(const n of [0,-1,NaN,Infinity,{},true,"$104"])
    noConclusion(R.pricePath({requestedPercent:5,currentPrice:n}),"current_price");
  for(const change of [null,undefined,".06",NaN,Infinity,-Infinity,-1,-2]){
    const p=defaults();p.estimate.change=change;
    noConclusion(R.assess(p),"cost_change");
  }
});

test("an overflowing real proposed price is rejected without invented base prices",()=>{
  noConclusion(R.pricePath({requestedPercent:100,currentPrice:Number.MAX_VALUE}),"price_range");
  noConclusion(R.assess({...defaults(),requestedPercent:1e308,currentPrice:1e308}),"price_range");
  const finite=R.pricePath({requestedPercent:Number.MAX_VALUE});
  assert.equal(finite.error,undefined);
  assert.ok(Number.isFinite(finite.requestedChange));
  assert.ok(Number.isFinite(finite.requestedFactor));
  assert.equal(finite.prices,null);
});

test("decimal input, comma input and explicit zero preserve current-price arithmetic",()=>{
  const r=R.pricePath({requestedPercent:" 4,5 ",currentPrice:"104,50"});
  assert.equal(r.requestedChange,.045);
  near(r.prices.proposed,109.2025);
  const zero=R.pricePath({requestedPercent:"-0",currentPrice:104});
  assert.equal(zero.requestedChange,0);
  assert.equal(zero.prices.proposed,104);
});

test("the module does not mutate the caller's data",()=>{
  const p=defaults();Object.freeze(p.estimate);Object.freeze(p);
  const before=JSON.stringify(p);
  assert.equal(R.assess(p).status,"below");
  assert.equal(JSON.stringify(p),before);
});
