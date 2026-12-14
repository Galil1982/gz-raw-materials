// Deliberately synthetic inputs for independent calculation checks.
const test=require("node:test");
const assert=require("node:assert/strict");
const {calculate,ecb,localRate}=require("../app/quick-math.js");
const a="2024-01-02",b="2024-01-03",c="2024-01-04";
const row=(v,d=[a,c])=>({d,v,src:v.map(()=>"test")});
const setup={price:row([100,110]),local:"CNY",country:"cn",base:"USD",quote:"USD",from:a,to:c,
  rates:{CNY:row([0.10,0.125]),EUR:row([1,1.1]),ILS:row([.25,.25])}};
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-11);
test("USD copper +10% and yuan +25% make copper 12% cheaper in yuan",()=>{
  const x=calculate(setup);
  close(x.start.localCost,1000);close(x.end.localCost,880);
  close(x.changes.localCost,-.12);close(x.changes.fx,.25);close(x.changes.material,.10);
});
test("Weaker yuan can make copper more expensive despite a fall in USD",()=>{
  const x=calculate({...setup,price:row([100,90]),rates:{CNY:row([.125,.10])}});
  close(x.start.localCost,800);close(x.end.localCost,900);close(x.changes.localCost,.125);
});
test("EUR or ILS as denominator preserves local costs",()=>{
  const q=calculate({...setup,quote:"EUR"}),s=calculate({...setup,quote:"ILS"});
  close(q.changes.material,0);close(q.changes.fx,1.25/1.1-1);
  close(s.start.material,400);close(s.end.material,440);
  for(const x of [q,s])close(x.changes.localCost,-.12);
});
test("CNY polypropylene in China stays in yuan regardless of quote currency",()=>{
  for(const quote of ["USD","ILS","EUR"]){
    const x=calculate({...setup,base:"CNY",quote});
    close(x.start.localCost,100);close(x.end.localCost,110);close(x.changes.localCost,.10);
  }
});
test("CNY material converted once for a European supplier",()=>{
  const x=calculate({...setup,base:"CNY",country:"gr",local:"EUR"});
  close(x.start.localCost,10);close(x.end.localCost,12.5);
});
test("Carried quotes preserve source dates and never look forward",()=>{
  const x=calculate({...setup,from:b,rates:{CNY:row([.1,.2,.25],[a,b,c])}});
  assert.equal(x.start.used.material.day,a);assert.equal(x.start.held,true);
  assert.equal(x.carries,1);close(x.start.localCost,500);
});
test("Missing, invalid, too old, or unchanged dates cannot result in a conclusion",()=>{
  for(const args of [{rates:{}},{from:"2024-02-31"},{from:c},{to:b},{to:"2024-01-30"},
    {price:row([0,200])},{from:"2019-01-01"},{price:null},{quote:"EUR",rates:{CNY:setup.rates.CNY}}]){
    const x=calculate({...setup,...args});assert.ok(x.error);assert.ok(!x.changes);
  }
});
test("All starts at first actual coverage without fabricating history",()=>{
  const x=calculate({...setup,from:"2019-01-01",all:true});assert.equal(x.start.date,a);assert.ok(x.coverage);
});
test("ECB validates date, direction, duplicates, unavailable status and nonpositive rates",()=>{
  const p={version:1,checked:c,source:"ECB",status:"ok",rates:{EUR:[[a,1],[c,1.1]],ILS:[[b,0],[c,1]],PLN:[[a,1],[a,1]],SEK:[[a,1],["2024-02-10",2]]}};
  assert.deepEqual(Object.keys(ecb(p)),["EUR"]);assert.deepEqual(ecb({...p,status:"unavailable"}),{});
});
test("Euro conversion factors keep predecessor currencies comparable across adoption",()=>{
  for(const [country,code,k,start,stop] of [["hr","HRK",7.53450,"2022-12-30","2023-01-02"],["bg","BGN",1.95583,"2025-12-31","2026-01-02"]]){
    const out=localRate(country,"EUR",{EUR:row([1,1.1],[start,stop]),[code]:row([1/k],[start])});
    close(out.v[0],1);close(out.v[1],1.1);assert.equal(out.d.length,2);
  }
});
test("a bridged currency check is known only when both source check times are valid",()=>{
  const earlier="2026-12-13T08:01:02Z",later="2026-12-14T08:01:02Z";
  const rates={HRK:{...row([.13],["2022-12-30"]),collected_at:earlier},
    EUR:{...row([1,1.1],["2022-12-30","2023-01-02"]),collected_at:later}};
  assert.equal(localRate("hr","EUR",rates).collected_at,earlier);
  for(const stamp of [undefined,"2026-12-14","2026-02-30T08:01:02Z","2026-12-14T08:01:02"]){
    assert.equal(localRate("hr","EUR",{...rates,EUR:{...rates.EUR,collected_at:stamp}}).collected_at,undefined);
  }
});
