"use strict";
// Synthetic owner fixtures exercise the established envelope with real WebCrypto.
// No production key or market price is read by these tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");
const {webcrypto, createHash} = require("node:crypto");

const script = readFileSync(join(__dirname, "../app/market.js"), "utf8");
const ID = "lme_cu_close", FILE = ID + ".json", UNIT = "USD/t";
const SOURCE = "Stock Market Data · LME 3M Close";
const STAMP = "2025-02-17T12:30:00Z";
const row = (date, value) => ({date, value, source:SOURCE});
const BASE = [row("2019-01-02",900), row("2025-02-10",995),
  row("2025-02-11",1000), row("2025-02-12",1002.5)];
const TAIL = [BASE[2],BASE[3],row("2025-02-13",1003),row("2025-02-14",1004)];
const FULL = [...BASE,TAIL[2],TAIL[3]];
const NEXT = [TAIL[3],row("2025-02-17",1005)];
const ROLLED = [...FULL,NEXT[1]];
const doc = rows => ({id:ID,unit:UNIT,rows});
const clone = value => JSON.parse(JSON.stringify(value));
const bytes = value => new TextEncoder().encode(JSON.stringify(value));
const sha = value => createHash("sha256").update(value).digest("hex");
const pack = value => Buffer.from(value).toString("base64url");
const ec = {name:"ECDH",namedCurve:"P-256"};
const owner = (async()=>{
  const pair = await webcrypto.subtle.generateKey(ec,true,["deriveBits"]);
  return {pair,raw:await webcrypto.subtle.exportKey("raw",pair.publicKey),
    jwk:await webcrypto.subtle.exportKey("jwk",pair.privateKey)};
})();

async function seal(value,file=FILE) {
  const {pair,raw} = await owner;
  const ephemeral = await webcrypto.subtle.generateKey(ec,true,["deriveBits"]);
  const shared = await webcrypto.subtle.deriveBits(
    {name:"ECDH",public:pair.publicKey},ephemeral.privateKey,256);
  const material = await webcrypto.subtle.importKey("raw",shared,"HKDF",false,["deriveKey"]);
  const nonce = webcrypto.getRandomValues(new Uint8Array(12));
  const info = new TextEncoder().encode("gz-market-v1/"+file);
  const key = await webcrypto.subtle.deriveKey(
    {name:"HKDF",hash:"SHA-256",salt:nonce,info},material,
    {name:"AES-GCM",length:256},false,["encrypt"]);
  const sealed = await webcrypto.subtle.encrypt(
    {name:"AES-GCM",iv:nonce,additionalData:info},key,bytes(value));
  return {v:1,recipient:pack(raw),
    ephemeral:pack(await webcrypto.subtle.exportKey("raw",ephemeral.publicKey)),
    nonce:pack(nonce),sealed:pack(sealed)};
}

async function part(rows,added,base=false) {
  const result = {first:rows[0].date,last:rows.at(-1).date,rows:rows.length,
    added,collected_at:STAMP,box:await seal(doc(rows))};
  if(!base) result.dates=rows.map(row=>row.date);
  return result;
}

function container(parts) {
  return {v:2,kind:"lme-close-history",id:ID,unit:UNIT,parts};
}

const fixture = (async()=>({
  legacy:await seal(doc(BASE)),
  base:await part(BASE,BASE.length,true),
  tail:await part(TAIL,2),
  next:await part(NEXT,1)
}))();

async function load(payload,{rows=FULL,id=ID,entry={},anonymous=false,stored=false}={}) {
  const {jwk} = await owner;
  const publicDoc = {id:"comex_hg",unit:"USD/lb",
    rows:[{date:"2025-02-12",value:1,source:"Synthetic public fixture"}]};
  const files = new Map([
    ["data/"+id+".json",bytes(payload)],
    ["data/comex_hg.json",bytes(publicDoc)]
  ]);
  const privateMeta = {status:"OK",private:true,unit:UNIT,rows:rows.length,
    first:rows[0].date,last:rows.at(-1).date,collected_at:STAMP,
    ...(payload?.v===2?{history_collected_at:payload.parts?.[0]?.collected_at}:{}),
    sha256:sha(files.get("data/"+id+".json")),...entry};
  const publicMeta = {status:"OK",unit:publicDoc.unit,rows:1,
    first:"2025-02-12",last:"2025-02-12",collected_at:STAMP,
    sha256:sha(files.get("data/comex_hg.json"))};
  const meta = {updated_at:"2025-02-17 12:30 UTC",
    series:{[id]:privateMeta,comex_hg:publicMeta}};
  files.set("data/latest.json",bytes(meta));
  const requests=[],saved=new Map(),replaced=[];
  if(stored && !anonymous) saved.set("gz_market_view",jwk.d);
  const market = vm.runInNewContext(script+"\nMarket;",{
    TextEncoder,TextDecoder,crypto:webcrypto,atob,btoa,
    location:{hash:anonymous||stored?"":"#view="+jwk.d,pathname:"/app/",search:""},
    history:{replaceState:(_state,_title,path)=>replaced.push(path)},
    localStorage:{getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value)},
    fetch:async(path,options)=>{
      assert.ok(!String(path).includes(jwk.d),"owner fixture stays out of requests");
      assert.equal(options.mode,"same-origin");
      assert.equal(options.redirect,"error");
      requests.push(String(path));
      const data=files.get(String(path).split("?")[0]);
      return {ok:!!data,arrayBuffer:async()=>data.slice().buffer};
    }
  });
  const result = await market.load([{id},{id:"comex_hg"}]);
  return {result,requests,saved,replaced};
}

function assertSeries(result,expected) {
  const actual=result.data[ID];
  assert.ok(actual,"private series is available");
  assert.deepEqual(Array.from(actual.d),expected.map(row=>row.date));
  assert.deepEqual(Array.from(actual.v),expected.map(row=>row.value));
  assert.deepEqual(Array.from(actual.src),expected.map(row=>row.source));
  assert.equal(actual.collected_at,STAMP);
  assert.equal(result.unlocked,true);
  assert.equal(result.missing.length,0);
}

async function rejects(payload,options={}) {
  const id=options.id||ID;
  const {result}=await load(payload,options);
  assert.equal(result.data[id],undefined);
  assert.deepEqual(Array.from(result.missing,item=>item.id),[id]);
  assert.ok(result.data.comex_hg,"an invalid private series never replaces valid public data");
  assert.equal(result.unlocked,false);
}

test("legacy envelopes still open through the existing owner view",async()=>{
  const {legacy}=await fixture;
  for(const stored of [false,true]) {
    const {result,replaced,saved}=await load(legacy,{rows:BASE,stored});
    assertSeries(result,BASE);
    assert.equal(saved.has("gz_market_view"),true);
    assert.deepEqual(replaced,stored?[]:["/app/"]);
  }
});

test("composite history retains the 2019 baseline and appends only new dates",async()=>{
  const {base,tail}=await fixture;
  const withServerMetadata={...tail,row_checksum:"1".repeat(64)};
  const {result}=await load(container([base,withServerMetadata]));
  assertSeries(result,FULL);
});

test("a repeated overlapping tail can add zero dates without duplicating history",async()=>{
  const {base,tail}=await fixture;
  const {result}=await load(container([base,tail,{...tail,added:0}]));
  assertSeries(result,FULL);
});

test("rollover joins a frozen tail to the next tail at an exact anchor",async()=>{
  const {base,tail,next}=await fixture;
  const {result}=await load(container([base,tail,next]),{rows:ROLLED});
  assertSeries(result,ROLLED);
});

test("anonymous clients do not fetch or open private composite data",async()=>{
  const {base,tail}=await fixture;
  const {result,requests,saved}=await load(container([base,tail]),{anonymous:true});
  assert.equal(result.data[ID],undefined);
  assert.ok(result.data.comex_hg);
  assert.equal(result.unlocked,false);
  assert.equal(result.missing.length,0);
  assert.ok(requests.every(path=>!path.includes(FILE)));
  assert.equal(saved.size,0);
});

test("the composite format is private and exclusive to the closing series",async()=>{
  const {base,tail}=await fixture;
  const good=container([base,tail]);
  for(const changed of [
    {...good,kind:"other"}, {...good,id:"other"}, {...good,unit:"CNY/t"},
    {...good,parts:[base]}, {...good,parts:null}
  ]) await rejects(changed);
  for(const value of [false,"true",1]) await rejects(good,{entry:{private:value}});
  await rejects(good,{id:"lme_cu_cash"});
});

test("part metadata and exact decrypted date lists are mandatory",async()=>{
  const {base,tail}=await fixture;
  for(const changed of [
    {...base,added:base.rows-1}, {...base,dates:BASE.map(row=>row.date)},
    {...base,rows:"4"}, {...base,rows:3.5}, {...base,first:"2019-01-03"},
    {...base,last:"2025-02-11"}, {...base,collected_at:"2025-02-17"},
    {...base,collected_at:"2025-02-30T12:30:00Z"},
    {...base,collected_at:"2025-02-17T25:30:00Z"}
  ]) await rejects(container([changed,tail]));
  for(const changed of [
    {...tail,added:1}, {...tail,added:"2"}, {...tail,added:-1},
    {...tail,rows:tail.rows+1}, {...tail,dates:undefined},
    {...tail,dates:tail.dates.slice(1)}, {...tail,dates:[...tail.dates].reverse()},
    {...tail,first:"2025-02-10"}, {...tail,last:"2025-02-17"},
    {...tail,collected_at:null}, {...tail,box:{...tail.box,v:2}}
  ]) await rejects(container([base,changed]));
});

test("overall manifest identity, date range, count and asset digest still apply",async()=>{
  const {base,tail}=await fixture;
  const payload=container([base,tail]);
  for(const entry of [
    {rows:FULL.length-1}, {first:"2025-02-10"}, {last:"2025-02-17"},
    {unit:"CNY/t"}, {sha256:"0".repeat(64)}
  ]) await rejects(payload,{entry});
});

test("manifest timestamps must match the latest and baseline part check times",async()=>{
  const {base,tail}=await fixture;
  const payload=container([base,tail]);
  await rejects(payload,{entry:{collected_at:"2025-02-17T12:31:00Z"}});
  await rejects(payload,{entry:{history_collected_at:"2025-02-17T12:29:00Z"}});
});

test("missing anchors, backdated insertions and missing overlap dates are rejected",async()=>{
  const {base}=await fixture;
  const cases=[
    [TAIL.slice(2),2],
    [[BASE[1],BASE[3],TAIL[2]],1],
    [[row("2025-02-07",990),...BASE.slice(1),TAIL[2]],1]
  ];
  for(const [rows,added] of cases) {
    await rejects(container([base,await part(rows,added)]));
  }
});

test("conflicting overlap prices cannot overwrite retained history",async()=>{
  const {base}=await fixture;
  const changed=clone(TAIL);
  changed[1].value=1002.500000001;
  await rejects(container([base,await part(changed,2)]));
});

test("invalid decrypted identities, observations and source labels are rejected",async()=>{
  const {base,tail}=await fixture;
  for(const changed of [
    {...doc(TAIL),id:"other"}, {...doc(TAIL),unit:"CNY/t"},
    {...doc(TAIL),rows:null}
  ]) await rejects(container([base,{...tail,box:await seal(changed)}]));
  const invalidRows=[];
  for(const value of [0,-1,null,"1003",Infinity]) {
    const rows=clone(TAIL);rows[2].value=value;invalidRows.push(rows);
  }
  for(const source of ["",null,"Westmetall · Copper cash"]) {
    const rows=clone(TAIL);rows[2].source=source;invalidRows.push(rows);
  }
  for(const date of ["2025-02-30","2025/02/13","2025-02-12"]) {
    const rows=clone(TAIL);rows[2].date=date;invalidRows.push(rows);
  }
  invalidRows.push([TAIL[1],TAIL[0],TAIL[2],TAIL[3]]);
  for(const rows of invalidRows) await rejects(container([base,await part(rows,2)]));
});

test("malformed or differently contextualized envelopes never expose a partial series",async()=>{
  const {base,tail}=await fixture;
  await rejects(container([base,{...tail,box:await seal(doc(TAIL),"other.json")} ]));
  await rejects(container([base,{...tail,box:{...tail.box,sealed:"invalid"}}]));
});
