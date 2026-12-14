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
  async function load(list) {
    const meta = await read("latest.json"), data = {};
    let unlocked = false;
    const outcomes = await Promise.allSettled(list.map(async s=>{
      const entry = meta.series[s.id], file = s.id + ".json";
      if(!entry || entry.status!=="OK" || !entry.sha256) throw Error("unavailable");
      if(entry.private && !local) return;
      const payload=await read(file,entry.sha256);
      const doc=entry.private ? await unlock(payload,file):payload;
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
