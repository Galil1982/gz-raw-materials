"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const C=require("../app/compare.js");
const cu="lme_cu_3m",alt="lme_cu_close",fx="cny_usd",ton="comex_hg_t";
// Synthetic series; distinct levels expose accidental concatenation.
const d=i=>"2025-01-"+String(i).padStart(2,"0");
const s=(days,base)=>({d:days.map(d),v:days.map((_,i)=>base*(1+i/10))});

test("Legacy copper and pound selections coalesce into a single chip each",()=>{
  const data={[cu]:{},[alt]:{},[ton]:{},lme_zn_cash:{},[fx]:{}};
  assert.deepEqual(C.normalize([alt,cu,"comex_hg",ton,fx,fx,"lme_zn_cash","unknown"],data),[cu,ton,fx,"lme_zn_cash"]);
  assert.deepEqual(C.normalize([alt,cu],{[alt]:{}}),[cu]);
  assert.deepEqual(C.normalize([alt,cu],{}),[]);
  assert.deepEqual(C.normalize(null,data),[]);
});
test("Short eligible window uses the most recent quote, preferring the later session on a tie",()=>{
  const series={[cu]:s([2,3,6,7,8],10),[alt]:s([3,6,7,8],1000)};
  assert.equal(C.preferred(d(3),d(8),series),alt);
  assert.equal(C.preferred(d(2),d(8),series),cu);
  assert.equal(C.preferred(d(3),d(8),{...series,[alt]:s([3,6,7],1000)}),cu);
  assert.equal(C.preferred(d(3),d(8),{...series,[cu]:s([3,6,7],10)}),alt);
  assert.equal(C.preferred(d(3),d(8),{...series,[alt]:s([3,7,8],1000)}),cu);
  assert.equal(C.preferred(d(2),d(20),series),null);
  assert.equal(C.preferred(d(7),d(3),series),null);
  assert.equal(C.preferred(d(7),d(9),{}),null);
});
test("A historical cutoff cannot use a future quote or merge two price feeds",()=>{
  const series={[cu]:s([2,3,6,7,8],10),[alt]:s([3,6,7,8],1000)};
  const history=C.daily([cu],d(2),d(7),series);
  assert.equal(history.ranked[0].id,cu);
  assert.deepEqual(history.ranked[0].points.map(p=>p.value),[10,11,12,13]);
  const recent=C.daily([cu],d(3),d(7),series);
  assert.equal(recent.ranked[0].id,alt);
  assert.deepEqual(recent.ranked[0].points.map(p=>p.value),[1000,1100,1200]);
});
test("Different calendars carry the preceding price and the actual observation date",()=>{
  const data={[fx]:s([2,3,7,9],10),[ton]:s([2,6,7,8],20)};
  const {ranked,keys}=C.daily([fx,ton],d(4),d(9),data);
  assert.deepEqual(keys,[4,6,7,8,9].map(d));
  assert.equal(ranked[0].points[0].date,d(3));
  assert.equal(ranked[0].points[1].date,d(3));
  assert.equal(ranked[1].points.at(-1).date,d(8));
  assert.ok(ranked.every(r=>r.carry));
  C.rank(ranked);
  assert.ok(ranked.every(r=>r.values[0]===100));
  assert.equal(ranked[0].id,ton);
});
test("Never bridges an unavailable listing or carries stale data for more than a week",()=>{
  const data={[fx]:s([2,15,16],10),[ton]:s([2,9,10,16],20),jtgroup:s([9,12],50)};
  const a=C.daily([fx,ton,"jtgroup"],d(2),d(16),data);
  assert.equal(a.excluded[0].key,"jtgroup");
  assert.equal(a.ranked[0].points[1].date,d(2));
  assert.equal(a.ranked[0].points[2],null);
  C.rank(a.ranked);
  assert.equal(a.ranked.find(x=>x.key===fx).values[2],null);
  assert.equal(C.daily([fx],d(2),d(24),data).ranked.length,0);
  assert.equal(C.daily([fx],d(2),d(2),data).ranked.length,0);
});
test("The 2019 boundary starts at the first common available date",()=>{
  const data={[fx]:{d:["2019-01-02","2019-01-04"],v:[10,13]},[ton]:{d:["2019-01-03","2019-01-04"],v:[20,21]}};
  const r=C.daily([fx,ton],"2019-01-01","2019-01-04",data);
  assert.equal(r.keys[0],"2019-01-03");
  assert.equal(r.ranked[0].points[0].date,"2019-01-02");
});
test("Monthly source requires every selected month and picks the freshest full one",()=>{
  const keys=["2024-12","2025-01"];
  const rows=last=>new Map([[keys[0],{ok:true,last:"2024-12-31"}],[keys[1],{ok:true,last}]]);
  const m={[cu]:rows(d(29)),[alt]:rows(d(29))},source={buckets:id=>m[id]};
  assert.equal(C.preferredMonth(keys,source),alt);
  m[cu]=rows(d(30));
  assert.equal(C.preferredMonth(keys,source),cu);
  m[alt]=rows(d(31));
  assert.equal(C.preferredMonth(keys,source),alt);
  m[alt].get(keys[0]).ok=false;
  assert.equal(C.preferredMonth(keys,source),cu);
  m[cu].delete(keys[1]);
  assert.equal(C.preferredMonth(keys,source),null);
});
