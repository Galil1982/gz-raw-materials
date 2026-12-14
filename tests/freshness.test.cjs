"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const Freshness=require("../app/freshness.js");
test("source checks use Israel winter and summer time independent of browser zone",()=>{
  assert.equal(Freshness.format("2026-12-14T07:15:00Z"),"14.12.2026, 09:15");
  assert.equal(Freshness.format("2026-07-14T07:15:00Z"),"14.07.2026, 10:15");
  assert.equal(Freshness.format("2026-12-14T23:30:00Z"),"15.12.2026, 01:30");
  assert.equal(Freshness.format("2026-12-14T09:15:00+02:00"),"14.12.2026, 09:15");
});
test("source dates, missing times and invalid timestamps do not become collection times",()=>{
  for(const value of [null,undefined,"",0,"2026-12-14","2026-12-14T07:15","2026-02-30T07:15:00Z","2026-12-14T24:00:00Z","bad"])
    assert.equal(Freshness.format(value),null,String(value));
  assert.equal(Freshness.label({last:"2026-12-14",updated_at:"2026-12-14 07:15 UTC"}),"שעת הבדיקה אינה זמינה");
});
test("a retained quote keeps its own known check and does not use a new bundle timestamp",()=>{
  assert.equal(Freshness.label({collected_at:"2026-12-11T07:15:00Z",updated_at:"2026-12-14 07:15 UTC"}),
    "נבדק: 11.12.2026, 09:15 · שעון ישראל");
  assert.equal(Freshness.format("2026-12-14 07:15 UTC"),"14.12.2026, 09:15");
});
