"use strict";
// All requests go to same-origin JSON. The private view key never goes in a request.
const Market = (() => {
  const buffer = text => new TextEncoder().encode(text);
  const unpack = s => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/") + "=".repeat((4-s.length%4)%4)), c=>c.charCodeAt(0));
  const pack = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
  const fragment = /^#view=([A-Za-z0-9_-]{43})$/.exec(location.hash);
  let local = fragment?.[1] || "";
  if (fragment) history.replaceState(null,"",location.pathname+location.search);
  if (!local) { try { local = localStorage.getItem("gz_market_view") || ""; } catch {} }
  let volatileKey;
  async function unlock(box, file) {
    if (!local || box.v !== 1) throw Error("view");
    const ec = {name:"ECDH",namedCurve:"P-256"}, peer = unpack(box.recipient);
    const subtle = crypto.subtle;
    volatileKey ??= subtle.importKey("jwk",{ kty:"EC",crv:"P-256",d:local,
      x:pack(peer.slice(1,33)), y:pack(peer.slice(33,65)) },ec,false,["deriveBits"]);
    const remote = await subtle.importKey("raw",unpack(box.ephemeral),ec,false,[]);
    const secret = await subtle.deriveBits({name:"ECDH",public:remote},await volatileKey,256);
    const material = await subtle.importKey("raw",secret,"HKDF",false,["deriveKey"]);
    const salt=unpack(box.nonce), info=buffer("gz-market-v1/"+file);
    const key=await subtle.deriveKey({name:"HKDF",hash:"SHA-256",salt,info},material,{name:"AES-GCM",length:256},false,["decrypt"]);
    const plain=await subtle.decrypt({name:"AES-GCM",iv:salt,additionalData:info},key,unpack(box.sealed));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  async function read(file,expected) {
    const res = await fetch("data/"+file+(expected?"?v="+expected.slice(0,16):""),{cache:"no-store",mode:"same-origin",redirect:"error"});
    if (!res.ok) throw Error("download");
    const bytes=await res.arrayBuffer();
    if (expected) {
      const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
      if(sha!==expected) throw Error("version");
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  const closeSource = "Stock Market Data · LME 3M Close";
  const isoDay = value => typeof value==="string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value+"T00:00:00Z")) &&
    new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
  const isoStamp = value => {
    if(typeof value!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
    return new Date(value).toISOString()===(value.includes(".")?value:value.slice(0,-1)+".000Z");
  };
  function closePart(doc,part,index) {
    if(!part || typeof part!=="object" || Array.isArray(part) ||
      !Number.isSafeInteger(part.rows) || part.rows<1 ||
      !Number.isSafeInteger(part.added) || part.added<0 || part.added>part.rows ||
      !isoDay(part.first) || !isoDay(part.last) || part.first>part.last ||
      !isoStamp(part.collected_at) || doc?.id!=="lme_cu_close" || doc.unit!=="USD/t" ||
      !Array.isArray(doc.rows) || doc.rows.length!==part.rows) throw Error("history part");
    if(doc.rows[0]?.date!==part.first || doc.rows.at(-1)?.date!==part.last) throw Error("history dates");
    let previous="";
    for(const row of doc.rows) {
      if(!row || !isoDay(row.date) || row.date<=previous ||
        !Number.isFinite(row.value) || row.value<=0 || row.source!==closeSource) throw Error("history row");
      previous=row.date;
    }
    if(index===0) {
      if(part.added!==part.rows || Object.prototype.hasOwnProperty.call(part,"dates")) throw Error("history baseline");
    } else if(!Array.isArray(part.dates) || part.dates.length!==part.rows ||
      part.dates.some((day,i)=>day!==doc.rows[i].date)) throw Error("history date list");
    return doc.rows;
  }
  async function openPrivate(payload,file) {
    if(payload?.v!==2) return unlock(payload,file);
    if(file!=="lme_cu_close.json" || payload.kind!=="lme-close-history" ||
      payload.id!=="lme_cu_close" || payload.unit!=="USD/t" ||
      !Array.isArray(payload.parts) || payload.parts.length<2) throw Error("history container");
    const rows=[],known=new Map();
    for(const [index,part] of payload.parts.entries()) {
      if(!part?.box || part.box.v!==1) throw Error("history envelope");
      const next=closePart(await unlock(part.box,file),part,index);
      if(index===0) {
        for(const row of next) {rows.push(row);known.set(row.date,row);}
        continue;
      }
      const priorLast=rows.at(-1).date, incoming=new Map(next.map(row=>[row.date,row]));
      if(!incoming.has(priorLast)) throw Error("history anchor");
      // Every retained observation in the overlap must remain present and exact.
      for(const row of rows) {
        if(row.date>=part.first && !incoming.has(row.date)) throw Error("history overlap missing date");
      }
      let added=0;
      for(const row of next) {
        if(row.date<=priorLast) {
          const previous=known.get(row.date);
          if(!previous || previous.value!==row.value) throw Error("history overlap conflict");
        } else {
          rows.push(row);known.set(row.date,row);added++;
        }
      }
      if(added!==part.added) throw Error("history added count");
    }
    return {id:payload.id,unit:payload.unit,rows};
  }
  async function load(list) {
    const meta = await read("latest.json"), data = {};
    let unlocked = false;
    const outcomes = await Promise.allSettled(list.map(async s=>{
      const entry = meta.series[s.id], file = s.id + ".json";
      if(!entry || entry.status!=="OK" || !entry.sha256) throw Error("unavailable");
      if(entry.private && !local) return;
      const payload=await read(file,entry.sha256);
      if(payload?.v===2 && entry.private!==true) throw Error("private history");
      const doc=entry.private ? await openPrivate(payload,file):payload;
      if(payload?.v===2 && (entry.collected_at!==payload.parts.at(-1).collected_at ||
        entry.history_collected_at!==payload.parts[0].collected_at)) throw Error("history timestamp");
      if(doc.id!==s.id || doc.unit!==entry.unit || !doc.rows?.length || doc.rows.length!==entry.rows ||
        doc.rows[0].date!==entry.first || doc.rows.at(-1).date!==entry.last) throw Error("series");
      const d=[],v=[],src=[];
      for(const row of doc.rows) {
        if(!/^\d{4}-\d\d-\d\d$/.test(row.date) || (d.length && row.date<=d.at(-1)) ||
          !Number.isFinite(row.value) || row.value<=0 || !row.source) throw Error("row");
        d.push(row.date);v.push(row.value);src.push(row.source);
      }
      data[s.id]={d,v,src,collected_at:entry.collected_at};
      if(entry.private) unlocked=true;
    }));
    if (unlocked && fragment) { try { localStorage.setItem("gz_market_view",local); } catch {} }
    if(!Object.keys(data).length) throw Error("no data");
    const missing = list.filter((s,i)=>outcomes[i].status==="rejected");
    return {meta,data,unlocked,missing};
  }
  return {load};
})();

